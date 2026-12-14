import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb, adminStorage } from "@/lib/firebase-admin";
import { resolveUserRole, hasPermission } from "@/lib/roles";
import { createNotification } from "@/lib/services/notification-service";
import { listMarketingMaterials } from "@/lib/services/marketing-material-service";
import {
  MARKETING_ALLOWED_TYPES,
  MARKETING_MAX_FILE_BYTES,
  MARKETING_STORAGE_PREFIX,
  isMarketingCategory,
} from "@/lib/marketing-materials";

// Quién puede publicar material: mismo permiso que ya protege el roster de
// brokers (admin + representante de onboarding). Samantha entra como admin.
const PERMISSION = "manage_brokers";

async function authorize(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) return { error: NextResponse.json({ error: "No autorizado" }, { status: 401 }) } as const;
  if (!adminDb || !adminStorage) {
    return { error: NextResponse.json({ error: "Servidor no configurado" }, { status: 500 }) } as const;
  }
  const role = await resolveUserRole(adminDb, user.uid, user.email);
  if (!hasPermission(role, PERMISSION)) {
    return {
      error: NextResponse.json({ error: "Acceso restringido. Se requiere permiso para gestionar brokers." }, { status: 403 }),
    } as const;
  }
  return { user, db: adminDb, storage: adminStorage } as const;
}

// GET sin brokerId → lista liviana de brokers con cuántos materiales tiene cada
// uno (NO reutiliza /api/admin/brokers: ese lee todos los clientes de todos los
// brokers y aquí solo hace falta elegir a quién entregarle el material).
// GET ?brokerId= → el material de ese broker.
export async function GET(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const brokerId = new URL(request.url).searchParams.get("brokerId");

    if (brokerId) {
      const materials = await listMarketingMaterials(brokerId);
      return NextResponse.json({ materials });
    }

    const [brokersSnap, materialsSnap] = await Promise.all([
      auth.db.collection("brokers").select("displayName", "name", "email", "brokerId", "role").get(),
      auth.db.collectionGroup("marketingMaterials").select().get(),
    ]);

    const counts = new Map<string, number>();
    materialsSnap.docs.forEach((d) => {
      const owner = d.ref.parent.parent?.id;
      if (owner) counts.set(owner, (counts.get(owner) || 0) + 1);
    });

    const brokers = brokersSnap.docs.map((d) => {
      const data = d.data();
      return {
        uid: d.id,
        displayName: String(data.displayName || data.name || "Broker sin nombre"),
        email: String(data.email || ""),
        brokerId: String(data.brokerId || ""),
        materialCount: counts.get(d.id) || 0,
      };
    });
    brokers.sort((a, b) => a.displayName.localeCompare(b.displayName, "es"));

    return NextResponse.json({ brokers });
  } catch (error) {
    console.error("Admin marketing materials GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// POST JSON. Dos formas:
//  - Enlace:  { brokerId, title, category, description?, kind:"link", url }
//  - Archivo: { brokerId, title, category, description?, kind:"file", file:{ storagePath, fileName } }
// El archivo ya lo subió el navegador a Storage (ver lib/storage/marketing-materials.ts);
// aquí solo se valida y se registra. Tamaño y tipo se leen de Storage, nunca del cliente.
export async function POST(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const body = await request.json();
    const brokerId = String(body.brokerId || "").trim();
    const title = String(body.title || "").trim();
    const description = String(body.description || "").trim();
    const kind = body.kind === "file" ? "file" : body.kind === "link" ? "link" : null;
    const notify = body.notify !== false;

    if (!brokerId) return NextResponse.json({ error: "brokerId es requerido" }, { status: 400 });
    if (!title || title.length > 120) {
      return NextResponse.json({ error: "El título es requerido (máximo 120 caracteres)" }, { status: 400 });
    }
    if (description.length > 500) {
      return NextResponse.json({ error: "La descripción no puede superar 500 caracteres" }, { status: 400 });
    }
    if (!isMarketingCategory(body.category)) {
      return NextResponse.json({ error: "Categoría inválida" }, { status: 400 });
    }
    if (!kind) return NextResponse.json({ error: "kind debe ser 'file' o 'link'" }, { status: 400 });

    const brokerSnap = await auth.db.collection("brokers").doc(brokerId).get();
    if (!brokerSnap.exists) return NextResponse.json({ error: "Broker no encontrado" }, { status: 404 });

    const authorSnap = await auth.db.collection("brokers").doc(auth.user.uid).get();
    const createdByName = String(
      authorSnap.data()?.displayName || authorSnap.data()?.name || auth.user.email || "Equipo E360"
    );

    const record: Record<string, unknown> = {
      title,
      description,
      category: body.category,
      kind,
      createdAt: new Date().toISOString(),
      createdById: auth.user.uid,
      createdByName,
    };

    if (kind === "link") {
      let parsed: URL;
      try {
        parsed = new URL(String(body.url || "").trim());
      } catch {
        return NextResponse.json({ error: "El enlace no es válido" }, { status: 400 });
      }
      if (parsed.protocol !== "https:") {
        return NextResponse.json({ error: "El enlace debe empezar con https://" }, { status: 400 });
      }
      record.url = parsed.toString();
    } else {
      const storagePath = String(body.file?.storagePath || "");
      const fileName = String(body.file?.fileName || "").trim();
      // La ruta DEBE estar bajo la carpeta del propio staff que registra: evita
      // que alguien apunte este endpoint a un archivo de otra parte del bucket.
      if (!storagePath.startsWith(`${MARKETING_STORAGE_PREFIX}/${auth.user.uid}/`) || storagePath.includes("..")) {
        return NextResponse.json({ error: "Ruta de archivo no válida" }, { status: 400 });
      }
      const file = auth.storage.bucket().file(storagePath);
      const [exists] = await file.exists();
      if (!exists) {
        return NextResponse.json({ error: "El archivo no se encontró en Storage. Vuelve a subirlo." }, { status: 400 });
      }
      const [meta] = await file.getMetadata();
      const size = Number(meta.size) || 0;
      const contentType = String(meta.contentType || "");
      if (size > MARKETING_MAX_FILE_BYTES) {
        await file.delete().catch(() => {});
        return NextResponse.json({ error: "El archivo supera el máximo permitido" }, { status: 400 });
      }
      if (!(MARKETING_ALLOWED_TYPES as readonly string[]).includes(contentType)) {
        await file.delete().catch(() => {});
        return NextResponse.json({ error: "Tipo de archivo no permitido" }, { status: 400 });
      }
      record.storagePath = storagePath;
      record.fileName = fileName || storagePath.split("/").pop() || "material";
      record.contentType = contentType;
      record.size = size;
    }

    const ref = await auth.db.collection("brokers").doc(brokerId).collection("marketingMaterials").add(record);

    if (notify) {
      await createNotification(brokerId, {
        title: "Nuevo material de mercadeo",
        message: `El equipo agregó "${title}" a tu material de mercadeo.`,
        link: "recursos",
      }).catch((err) => console.error("No se pudo notificar al broker:", err));
    }

    return NextResponse.json({ success: true, id: ref.id });
  } catch (error) {
    console.error("Admin marketing materials POST error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// DELETE ?brokerId=&id= — borra el registro y, si era archivo, también de Storage.
export async function DELETE(request: Request) {
  const auth = await authorize(request);
  if ("error" in auth) return auth.error;

  try {
    const params = new URL(request.url).searchParams;
    const brokerId = params.get("brokerId");
    const id = params.get("id");
    if (!brokerId || !id) {
      return NextResponse.json({ error: "brokerId e id son requeridos" }, { status: 400 });
    }

    const ref = auth.db.collection("brokers").doc(brokerId).collection("marketingMaterials").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Material no encontrado" }, { status: 404 });

    const storagePath = snap.data()?.storagePath;
    if (storagePath) {
      await auth.storage.bucket().file(String(storagePath)).delete().catch((err) => {
        console.error(`No se pudo borrar ${storagePath} de Storage:`, err);
      });
    }
    await ref.delete();

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Admin marketing materials DELETE error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
