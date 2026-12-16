import type { Metadata } from "next";
import ResetPasswordClient from "./ResetPasswordClient";

// El enlace del correo trae un código de un solo uso en la URL: no se indexa y
// no se envía como Referer a ningún recurso externo.
export const metadata: Metadata = {
  title: "Restablecer contraseña",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function RestablecerPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const raw = params.oobCode;
  const oobCode = typeof raw === "string" ? raw : "";

  return <ResetPasswordClient oobCode={oobCode} />;
}
