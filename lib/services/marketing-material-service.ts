import { adminDb, adminStorage } from "@/lib/firebase-admin";
import {
  isMarketingCategory,
  type MarketingMaterial,
} from "@/lib/marketing-materials";

// Las URLs firmadas se generan en cada lectura y duran 2 horas: el broker las
// pide cada vez que abre Recursos, así que el material nunca "caduca" para él.
const SIGNED_URL_EXPIRY_MS = 2 * 60 * 60 * 1000;

function materialsRef(brokerId: string) {
  if (!adminDb) throw new Error("Servidor no configurado");
  return adminDb.collection("brokers").doc(brokerId).collection("marketingMaterials");
}

export async function listMarketingMaterials(brokerId: string): Promise<MarketingMaterial[]> {
  const snap = await materialsRef(brokerId).orderBy("createdAt", "desc").get();
  const bucket = adminStorage?.bucket();

  return Promise.all(
    snap.docs.map(async (docSnap) => {
      const d = docSnap.data();
      const kind: "file" | "link" = d.kind === "file" ? "file" : "link";

      let url: string | null = kind === "link" ? String(d.url || "") || null : null;
      if (kind === "file" && bucket && d.storagePath) {
        try {
          const [signed] = await bucket.file(String(d.storagePath)).getSignedUrl({
            action: "read",
            expires: Date.now() + SIGNED_URL_EXPIRY_MS,
            // Fuerza la descarga con el nombre original en vez de abrir el visor.
            responseDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(String(d.fileName || "material"))}`,
          });
          url = signed;
        } catch (err) {
          console.error(`No se pudo generar URL firmada para ${d.storagePath}:`, err);
        }
      }

      return {
        id: docSnap.id,
        title: String(d.title || "Sin título"),
        description: String(d.description || ""),
        category: isMarketingCategory(d.category) ? d.category : "otro",
        kind,
        url,
        fileName: d.fileName ? String(d.fileName) : undefined,
        contentType: d.contentType ? String(d.contentType) : undefined,
        size: typeof d.size === "number" ? d.size : undefined,
        createdAt: String(d.createdAt || ""),
        createdByName: String(d.createdByName || "Equipo E360"),
      } satisfies MarketingMaterial;
    })
  );
}
