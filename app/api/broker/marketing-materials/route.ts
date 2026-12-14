import { NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase-admin";
import { listMarketingMaterials } from "@/lib/services/marketing-material-service";

// El broker ve SOLO su propio material (el uid sale del token, nunca de un
// parámetro). Todo acceso a esta subcolección pasa por aquí: firestore.rules la
// bloquea del lado cliente.
export async function GET(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  try {
    const materials = await listMarketingMaterials(user.uid);
    return NextResponse.json({ materials });
  } catch (error) {
    console.error("Broker marketing materials GET error:", error);
    const message = error instanceof Error ? error.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
