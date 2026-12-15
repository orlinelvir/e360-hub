import { NextResponse, after } from "next/server";
import { verifyAuthToken, adminDb, adminStorage } from "@/lib/firebase-admin";
import { resolveBrokerCredentials } from "@/lib/resolve-broker-credentials";
import { createGHLContact, createOpportunityInPipeline } from "@/lib/ghl";
import { resolvePipelineCluster, resolveCentralDepartment } from "@/lib/service-routing";
import { sendWelcomeApplicationEmail, sendHardMoneyWorkScopeEmail } from "@/lib/email/send";
import { addCaseDocument } from "@/lib/services/case-service";
import { notifyStaffOfNewCase } from "@/lib/services/notification-service";
import { checkRateLimit } from "@/lib/services/rate-limit-service";
import { servicesData } from "@/app/hub/broker-onboarding/data/services";
import { resolveMimeType, validateFileType } from "@/lib/file-types";

// Vercel limita el tamaño del body de las funciones serverless (~4.5MB en la
// mayoría de los planes) — con applicationFile y workScopeFile pudiendo venir
// juntos en Hard Money (ver abajo), 8MB cada uno (16MB combinados) garantizaba
// un 413 "Request Entity Too Large" de la plataforma ANTES de que este código
// corriera — confirmado en producción: varios brokers no podían admitir
// clientes de Financiamiento y veían "Unexpected token 'R'... is not valid
// JSON" (el cuerpo del 413 es texto plano, no JSON). 2MB cada uno deja
// suficiente margen incluso con ambos archivos presentes a la vez.
const MAX_APPLICATION_FILE_SIZE = 2 * 1024 * 1024;
const WORK_SCOPE_SIGNED_URL_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_LIMIT_MAX = 15;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

export async function POST(request: Request) {
  const user = await verifyAuthToken(request);
  if (!user) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  if (!adminDb) {
    return NextResponse.json({ error: "Servidor no configurado" }, { status: 500 });
  }

  const rateLimit = await checkRateLimit(user.uid, "services-submit", RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!rateLimit.allowed) {
    const retrySeconds = Math.ceil((rateLimit.retryAfterMs || 0) / 1000);
    return NextResponse.json(
      { error: `Demasiadas solicitudes seguidas. Intenta de nuevo en ${retrySeconds} segundos.` },
      { status: 429 }
    );
  }

  try {
    const formData = await request.formData();
    const firstName = (formData.get("firstName") as string) || "";
    const lastName = (formData.get("lastName") as string) || "";
    const email = (formData.get("email") as string) || "";
    const phone = (formData.get("phone") as string) || "";
    const service = (formData.get("service") as string) || "";
    const serviceId = (formData.get("serviceId") as string) || "";
    const amount = (formData.get("amount") as string) || "";
    const notes = (formData.get("notes") as string) || "";

    const applicationFileEntry = formData.get("applicationFile");
    const applicationFile = applicationFileEntry instanceof File && applicationFileEntry.size > 0 ? applicationFileEntry : null;
    const officialFormConfirmed = formData.get("officialFormConfirmed") === "true";

    // Pedido de JP: en Préstamo Hipotecario, si es Hard Money el broker puede
    // adjuntar el work scope (cotización del negocio) directo al admitir al
    // cliente, para que no dependa de acordarse de reenviarlo él mismo.
    const isHardMoney = formData.get("isHardMoney") === "true";
    const workScopeFileEntry = formData.get("workScopeFile");
    const workScopeFile = workScopeFileEntry instanceof File && workScopeFileEntry.size > 0 ? workScopeFileEntry : null;

    if (!firstName || !email) {
      return NextResponse.json(
        { error: "Nombre y email son requeridos" },
        { status: 400 }
      );
    }

    if (applicationFile) {
      const applicationTypeError = validateFileType(applicationFile, "pdf");
      if (applicationTypeError) {
        return NextResponse.json({ error: `PDF de la solicitud: ${applicationTypeError}` }, { status: 400 });
      }
      if (applicationFile.size > MAX_APPLICATION_FILE_SIZE) {
        return NextResponse.json({ error: "El PDF de la solicitud no debe superar 2MB" }, { status: 400 });
      }
    }

    if (workScopeFile) {
      const workScopeTypeError = validateFileType(workScopeFile, "image_or_pdf");
      if (workScopeTypeError) {
        return NextResponse.json({ error: `Work scope: ${workScopeTypeError}` }, { status: 400 });
      }
      if (workScopeFile.size > MAX_APPLICATION_FILE_SIZE) {
        return NextResponse.json({ error: "El work scope no debe superar 2MB" }, { status: 400 });
      }
    }

    const pipelineCluster = resolvePipelineCluster(serviceId, service);
    const centralDepartment = resolveCentralDepartment(serviceId, service);

    // Requisito de verificación: para servicios de Financiamiento, sin la confirmación
    // del formulario oficial de E360 o el PDF de la subcuenta propia del broker, no hay
    // ninguna prueba de que el cliente realmente presentó la solicitud.
    const isFinancingService = pipelineCluster === "fondeo_rapido" || pipelineCluster === "real_estate";
    if (isFinancingService && !officialFormConfirmed && !applicationFile) {
      return NextResponse.json(
        { error: "Para completar la solicitud de financiamiento, confirma que el cliente llenó el formulario oficial de E360 o adjunta el PDF de la solicitud de tu subcuenta." },
        { status: 400 }
      );
    }

    const brokerSnap = await adminDb.collection("brokers").doc(user.uid).get();
    if (!brokerSnap.exists) {
      return NextResponse.json({ error: "Perfil de broker no encontrado" }, { status: 404 });
    }

    const brokerData = brokerSnap.data();
    const brokerName = brokerData?.displayName || brokerData?.email || "Broker";
    const brokerEmail = brokerData?.email || "";

    const amountNum = Number(amount) || 0;
    const fullName = `${firstName} ${lastName || ""}`.trim();

    // Comisión real por servicio (ver ServiceDetail.commissionRate) — antes
    // esto era un 5% fijo para TODOS los servicios sin importar lo que decía
    // el catálogo, así que "AdiosDeudas" (2%) o cualquier servicio con una
    // tasa real distinta nunca se habría reflejado en el monto guardado. Si
    // el servicio no define una tasa, se mantiene el 5%/$250 histórico.
    const matchedService = serviceId ? servicesData.find((s) => s.id === serviceId) : undefined;
    const hasCustomRate = matchedService?.commissionRate !== undefined;
    const commissionRate = matchedService?.commissionRate ?? 0.05;
    const estimatedCommission = amountNum > 0
      ? Math.round(amountNum * commissionRate)
      : (hasCustomRate ? 0 : 250);

    const resolvedServiceId = serviceId || "hub-admision";
    const normalizedEmail = email.trim().toLowerCase();

    // Antes de crear un cliente nuevo: si este broker ya tiene un caso SIN
    // RESOLVER (no aprobado/declinado/fondeado) para el mismo correo y el
    // mismo servicio, tratamos esto como un reenvío accidental (ej. se le fue
    // el internet al broker y no vio la confirmación, así que le dio
    // "Someter" otra vez) y actualizamos ese caso en vez de duplicarlo — esto
    // es justo lo que estaba generando los contactos duplicados en "Mis
    // Clientes" que reportaron los brokers (19 nov 2026). Si el caso anterior
    // ya se resolvió, sí es un intento legítimamente nuevo y se crea uno.
    const RESOLVED_STATUSES = new Set(["approved", "rejected", "funded"]);
    const clientsCollection = adminDb.collection("brokers").doc(user.uid).collection("clients");
    const existingSnap = await clientsCollection
      .where("emailNormalized", "==", normalizedEmail)
      .where("serviceId", "==", resolvedServiceId)
      .get();
    const existingDoc = existingSnap.docs.find((d) => !RESOLVED_STATUSES.has(d.data().status));

    const sharedClientFields = {
      name: fullName,
      firstName,
      lastName: lastName || "",
      email,
      emailNormalized: normalizedEmail,
      phone: phone || "",
      serviceId: resolvedServiceId,
      serviceName: service || "General",
      service: service || "General",
      amount: amountNum,
      estimatedCommission,
      notes: notes || "",
      brokerId: user.uid,
      brokerName,
      brokerEmail
    };

    const leadRef = existingDoc ? existingDoc.ref : clientsCollection.doc();

    if (existingDoc) {
      await leadRef.update({
        ...sharedClientFields,
        lastActivity: "Solicitud reenviada desde E360 Hub",
        // Este endpoint es el formulario real de "Admitir Cliente" — para
        // servicios de financiamiento ya se validó arriba que hay confirmación
        // del formulario oficial o un PDF adjunto, así que el caso vuelve
        // directamente a "en revisión", no a un lead sin verificar.
        status: "in_review",
        syncStatus: "pending"
      });
    } else {
      await leadRef.set({
        ...sharedClientFields,
        stage: "lead",
        createdAt: new Date().toISOString(),
        lastActivity: "Admitido desde E360 Hub",
        ghlContactId: "",
        ghlOpportunityId: "",
        status: "in_review",
        syncStatus: "pending"
      });
    }

    if (applicationFile && adminStorage) {
      try {
        const buffer = Buffer.from(await applicationFile.arrayBuffer());
        const storagePath = `case-documents/${user.uid}/${leadRef.id}/${Date.now()}-${applicationFile.name}`;
        await adminStorage.bucket().file(storagePath).save(buffer, { contentType: "application/pdf" });
        await addCaseDocument(user.uid, leadRef.id, {
          fileName: applicationFile.name,
          storagePath,
          contentType: "application/pdf",
          size: applicationFile.size,
          uploadedByName: brokerName,
          uploadedById: user.uid
        });
      } catch (error) {
        console.error("Error subiendo el PDF de la solicitud del broker:", error);
      }
    }

    if (isHardMoney && workScopeFile && adminStorage) {
      try {
        const buffer = Buffer.from(await workScopeFile.arrayBuffer());
        const storagePath = `case-documents/${user.uid}/${leadRef.id}/${Date.now()}-${workScopeFile.name}`;
        await adminStorage.bucket().file(storagePath).save(buffer, { contentType: resolveMimeType(workScopeFile) });
        await addCaseDocument(user.uid, leadRef.id, {
          fileName: workScopeFile.name,
          storagePath,
          contentType: resolveMimeType(workScopeFile),
          size: workScopeFile.size,
          uploadedByName: brokerName,
          uploadedById: user.uid
        });

        const [fileUrl] = await adminStorage.bucket().file(storagePath).getSignedUrl({
          action: "read",
          expires: Date.now() + WORK_SCOPE_SIGNED_URL_EXPIRY_MS
        });

        after(() =>
          sendHardMoneyWorkScopeEmail({
            brokerName,
            clientName: fullName,
            fileUrl,
            fileName: workScopeFile.name
          })
        );
      } catch (error) {
        console.error("Error subiendo o enviando el work scope de Hard Money:", error);
      }
    }

    const { locationId: brokerLocationId, apiKey: brokerApiKey } = await resolveBrokerCredentials(user.uid, request);

    // En un reenvío (existingDoc), reusa el contacto/oportunidad que ya se
    // había creado antes en vez de generar uno nuevo — mismo patrón que ya
    // usa app/api/admin/retry-sync/route.ts para este problema exacto.
    let brokerContactId: string | null = existingDoc?.data().brokerContactId || null;
    let brokerOpportunityId: string | null = existingDoc?.data().brokerOpportunityId || null;

    if (brokerLocationId && brokerApiKey && !brokerContactId) {
      try {
        const contactData = {
          firstName,
          lastName,
          email,
          phone,
          source: "E360 Hub - Broker",
          tags: ["E360 Hub Lead", "Broker Referral"]
        };

        const brokerContact = await createGHLContact(contactData, brokerLocationId, brokerApiKey);
        brokerContactId = brokerContact.contact?.id || null;
        console.log("Broker Contact Created:", { contactId: brokerContactId });

        if (brokerContactId) {
          brokerOpportunityId = await createOpportunityInPipeline({
            locationId: brokerLocationId,
            apiKey: brokerApiKey,
            contactId: brokerContactId,
            name: fullName,
            monetaryValue: amountNum,
            cluster: pipelineCluster
          });
          console.log("Broker Opportunity Created:", { opportunityId: brokerOpportunityId, cluster: pipelineCluster });
        }
      } catch (error) {
        console.error("Error syncing to broker CRM:", error);
      }
    }

    const CENTRAL_CREDENTIALS: Record<typeof centralDepartment, { locationId?: string; apiKey?: string }> = {
      financial: { locationId: process.env.GHL_E360_FINANCIAL_LOCATION_ID, apiKey: process.env.GHL_E360_FINANCIAL_API_KEY },
      // Seguros y financiamiento comparten la misma subcuenta central "E360 Broker (Funding Form Submissions)".
      // Si no hay credenciales específicas de seguros, cae al financiero.
      insurance: {
        locationId: process.env.GHL_E360_INSURANCE_LOCATION_ID || process.env.GHL_E360_FINANCIAL_LOCATION_ID,
        apiKey: process.env.GHL_E360_INSURANCE_API_KEY || process.env.GHL_E360_FINANCIAL_API_KEY
      },
      corporate: { locationId: process.env.GHL_E360_CORPORATE_LOCATION_ID, apiKey: process.env.GHL_E360_CORPORATE_API_KEY }
    };

    const centralLocationId = CENTRAL_CREDENTIALS[centralDepartment].locationId;
    const centralApiKey = CENTRAL_CREDENTIALS[centralDepartment].apiKey;

    console.log("Central department resolved:", { serviceId: serviceId || null, service, centralDepartment, pipelineCluster, hasCredentials: Boolean(centralLocationId && centralApiKey) });

    let centralContactId: string | null = existingDoc?.data().centralContactId || null;
    let centralOpportunityId: string | null = existingDoc?.data().centralOpportunityId || null;

    if (centralLocationId && centralApiKey && !centralContactId) {
      try {
        const contactData = {
          firstName,
          lastName,
          email,
          phone,
          source: "E360 Hub - Central",
          tags: ["E360 Hub Lead", "Broker Attribution"],
          customFields: [
            { id: "Ro68oxRsiDgWQWJ0c0uO", key: "E360_Broker_ID", value: user.uid },
            { id: "MgfZiiWQpH60JLH7le9i", key: "E360_Broker_Name", value: brokerName },
            { id: "RdiSyHKjSCYOsGSfG1vh", key: "E360_Broker_Email", value: brokerEmail }
          ]
        };

        const centralContact = await createGHLContact(contactData, centralLocationId, centralApiKey);
        centralContactId = centralContact.contact?.id || null;
        console.log("Central Contact Created:", { contactId: centralContactId });

        if (centralContactId) {
          centralOpportunityId = await createOpportunityInPipeline({
            locationId: centralLocationId,
            apiKey: centralApiKey,
            contactId: centralContactId,
            name: fullName,
            monetaryValue: amountNum,
            cluster: pipelineCluster
          });
          console.log("Central Opportunity Created:", { opportunityId: centralOpportunityId, cluster: pipelineCluster });
        }
      } catch (error) {
        console.error("Error syncing to central CRM:", error);
      }
    }

    const brokerSynced = Boolean(brokerContactId);
    const centralSynced = Boolean(centralContactId);
    const finalSyncStatus = (brokerSynced || centralSynced) ? "synced" : "failed";

    await leadRef.update({
      syncStatus: finalSyncStatus,
      ghlContactId: brokerContactId || "",
      ghlOpportunityId: brokerOpportunityId || "",
      brokerContactId,
      brokerOpportunityId,
      centralContactId,
      centralOpportunityId,
      syncedAt: new Date().toISOString()
    });

    after(() =>
      sendWelcomeApplicationEmail({
        brokerEmail,
        brokerName,
        clientName: fullName,
        serviceName: service || "tu solicitud",
      })
    );

    after(() =>
      notifyStaffOfNewCase({
        cluster: pipelineCluster,
        clientName: fullName,
        serviceName: service || "Servicio",
        brokerName
      })
    );

    return NextResponse.json({
      success: true,
      leadId: leadRef.id,
      syncStatus: finalSyncStatus,
      brokerSync: brokerSynced,
      centralSync: centralSynced,
      warning: finalSyncStatus === "failed"
        ? "El cliente se guardó en E360 Hub, pero no se pudo sincronizar con el CRM. Verifica tus credenciales en 'Mi Perfil' o contacta a soporte."
        : undefined
    });

  } catch (error) {
    console.error("Service submit error:", error);
    return NextResponse.json(
      { error: "Error al procesar el formulario" },
      { status: 500 }
    );
  }
}
