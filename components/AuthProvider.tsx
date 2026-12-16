"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { 
  onIdTokenChanged, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signInWithPopup, 
  signOut,
  User 
} from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { isValidBrokerId } from "@/lib/broker-id";
import { auth, db, googleProvider } from "@/lib/firebase";
import { DEFAULT_BROKER_TIER } from "@/lib/constants/broker";

interface BrokerUserProfile {
  uid: string;
  email: string;
  displayName?: string;
  ghlLocationId?: string;
  ghlApiKey?: string;
  ghlConnected?: boolean;
  role?: string;
  tier?: string;
  phone?: string;
  nmlsId?: string;
  createdAt?: string;
  brokerId?: string;
  // Cuándo el broker vio el popup "Tu ID de Broker E360" (una sola vez).
  brokerIdSeenAt?: string;
  taxOfficeAccess?: boolean;
}

// Llamado tras cualquier creación/carga del perfil — asigna (o confirma)
// brokerId, dispara el correo de bienvenida y el sync a GHL central la
// primera vez, de forma idempotente (ver app/api/broker/register-complete).
// Nunca debe bloquear ni tumbar el login/registro si falla.
// Devuelve el brokerId asignado (o null si falló) para que quien llama pueda
// actualizar el perfil en pantalla sin esperar a recargar la página.
async function completeRegistration(idToken: string): Promise<string | null> {
  try {
    const res = await fetch("/api/broker/register-complete", {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}` }
    });
    const data = await res.json().catch(() => null);
    return res.ok && typeof data?.brokerId === "string" && data.brokerId ? data.brokerId : null;
  } catch (err) {
    console.warn("No se pudo completar el registro del broker (brokerId/correo/GHL):", err);
    return null;
  }
}

interface AuthContextType {
  user: User | null;
  profile: BrokerUserProfile | null;
  loading: boolean;
  loginWithEmail: (email: string, pass: string) => Promise<void>;
  registerWithEmail: (email: string, pass: string, name: string, referredBySlug?: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  markBrokerIdSeen: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  profile: null,
  loading: true,
  loginWithEmail: async () => {},
  registerWithEmail: async () => {},
  loginWithGoogle: async () => {},
  resetPassword: async () => {},
  logout: async () => {},
  markBrokerIdSeen: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<BrokerUserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        try {
          const token = await currentUser.getIdToken(true);
          await fetch("/api/auth/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
          });
          
          const userDocRef = doc(db, "brokers", currentUser.uid);
          const snap = await getDoc(userDocRef);
          if (snap.exists()) {
            const existingProfile = snap.data() as BrokerUserProfile;
            setProfile(existingProfile);
            // Red de seguridad: si por lo que sea nunca se llamó (o falló) la
            // vez anterior, cualquier carga de perfil sin brokerId lo vuelve
            // a intentar — barato e idempotente.
            // Cuenta un ID de relleno viejo ("BRK-360-001") como "sin ID".
            if (!isValidBrokerId(existingProfile.brokerId)) {
              completeRegistration(token).then((id) => {
                if (id) setProfile((prev) => (prev ? { ...prev, brokerId: id } : prev));
              });
            }
          } else {
            const newProfile: BrokerUserProfile = {
              uid: currentUser.uid,
              email: currentUser.email || "",
              displayName: currentUser.displayName || "Broker E360",
              ghlLocationId: "",
              role: "broker",
              tier: DEFAULT_BROKER_TIER,
              createdAt: new Date().toISOString()
            };
            await setDoc(userDocRef, newProfile, { merge: true });
            setProfile(newProfile);
            completeRegistration(token).then((id) => {
              if (id) setProfile((prev) => (prev ? { ...prev, brokerId: id } : prev));
            });
          }
        } catch (e) {
          console.error("Error al cargar perfil de Firestore:", e);
        }
      } else {
        await fetch("/api/auth/session", { method: "DELETE" });
        setProfile(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  const loginWithEmail = async (email: string, pass: string) => {
    await signInWithEmailAndPassword(auth, email, pass);
  };

  const registerWithEmail = async (email: string, pass: string, name: string, referredBySlug?: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    const newProfile: BrokerUserProfile = {
      uid: cred.user.uid,
      email,
      displayName: name,
      ghlLocationId: "",
      role: "broker",
      tier: DEFAULT_BROKER_TIER,
      createdAt: new Date().toISOString()
    };
    await setDoc(doc(db, "brokers", cred.user.uid), newProfile, { merge: true });
    setProfile(newProfile);

    const token = await cred.user.getIdToken();

    // Await a propósito (a diferencia de los otros 2 call sites): este es el
    // momento de más valor para tener el brokerId/correo/GHL listos antes de
    // que el broker siga navegando.
    const assignedId = await completeRegistration(token);
    if (assignedId) setProfile((prev) => (prev ? { ...prev, brokerId: assignedId } : prev));

    if (referredBySlug) {
      try {
        await fetch("/api/broker/register-referral", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ referralSlug: referredBySlug })
        });
      } catch (err) {
        // No debe bloquear el registro si esto falla — el referido simplemente
        // no queda atribuido, no es un error fatal para el nuevo broker.
        console.warn("No se pudo registrar el referido:", err);
      }
    }
  };

  const loginWithGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  // El reset ya no usa sendPasswordResetEmail del SDK de Firebase (correo genérico
  // en inglés y sin aviso si la cuenta no existe): pasa por /api/auth/password-reset,
  // que envía la plantilla de E360 por Resend. Los errores llevan un `code` con el
  // mismo formato que los de Firebase para que la pantalla de login los siga leyendo.
  const resetPassword = async (email: string) => {
    const res = await fetch("/api/auth/password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (res.ok) return;

    const data = (await res.json().catch(() => ({}))) as { error?: string };
    const err = new Error(data.error || "No se pudo enviar el correo de recuperación.") as Error & { code?: string };
    if (res.status === 400) err.code = "auth/invalid-email";
    else if (res.status === 429) err.code = "auth/too-many-requests";
    throw err;
  };

  const logout = async () => {
    await signOut(auth);
  };

  // El broker ya vio su ID: no se le vuelve a mostrar el popup. brokerIdSeenAt no
  // está en protectedBrokerFields (firestore.rules), así que el dueño puede escribirlo.
  const markBrokerIdSeen = async () => {
    if (!user) return;
    const seenAt = new Date().toISOString();
    setProfile((prev) => (prev ? { ...prev, brokerIdSeenAt: seenAt } : prev));
    try {
      await setDoc(doc(db, "brokers", user.uid), { brokerIdSeenAt: seenAt }, { merge: true });
    } catch (err) {
      console.warn("No se pudo guardar que el broker vio su ID:", err);
    }
  };

  return (
    <AuthContext.Provider value={{ user, profile, loading, loginWithEmail, registerWithEmail, loginWithGoogle, resetPassword, logout, markBrokerIdSeen }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
