"use client";

// Carga (con caché corta en memoria) el directorio de brokers del Centro de
// Rondas. Lo comparten el selector del Redactor y la vista "Brokers", así que
// abrir el uno después del otro no vuelve a pegarle al servidor.

import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import type { BrokerDirectoryEntry, BrokerDirectoryResponse, CreditRepairFlag } from "@/lib/credit-repair/broker-directory-types";

const TTL_MS = 2 * 60 * 1000;
let cache: { uid: string; at: number; brokers: BrokerDirectoryEntry[] } | null = null;
let inflight: { uid: string; promise: Promise<BrokerDirectoryEntry[]> } | null = null;
// Sube al invalidar: una respuesta que salió ANTES de un envío no debe volver a la caché.
let generation = 0;

async function fetchDirectory(user: User): Promise<BrokerDirectoryEntry[]> {
  const token = await user.getIdToken();
  const res = await fetch("/api/credit-repair/brokers", { headers: { Authorization: `Bearer ${token}` } });
  const raw = await res.text();
  let data: Partial<BrokerDirectoryResponse> & { error?: string } = {};
  try {
    data = JSON.parse(raw);
  } catch {
    /* respuesta no JSON (p. ej. 413/502 de Vercel) */
  }
  if (!res.ok) throw new Error(data.error || `No se pudo cargar la lista de brokers (${res.status}).`);
  return Array.isArray(data.brokers) ? data.brokers : [];
}

export function loadBrokerDirectory(user: User, force = false): Promise<BrokerDirectoryEntry[]> {
  if (!force && cache && cache.uid === user.uid && Date.now() - cache.at < TTL_MS) return Promise.resolve(cache.brokers);
  if (!force && inflight && inflight.uid === user.uid) return inflight.promise;
  const startedAt = generation;
  const promise = fetchDirectory(user)
    .then((brokers) => {
      if (startedAt === generation) cache = { uid: user.uid, at: Date.now(), brokers };
      return brokers;
    })
    .finally(() => {
      if (inflight?.promise === promise) inflight = null;
    });
  inflight = { uid: user.uid, promise };
  return promise;
}

/** Refleja en la caché un cambio de marca ya guardado en el servidor (sin recargar el directorio entero). */
export function patchCachedBrokerFlag(uids: string[], flag: CreditRepairFlag | null): void {
  if (!cache) return;
  const set = new Set(uids);
  cache = { ...cache, brokers: cache.brokers.map((b) => (set.has(b.uid) ? { ...b, creditRepairFlag: flag } : b)) };
}

/** Invalida la caché (p. ej. tras enviar un correo, cambia "último contacto"). */
export function invalidateBrokerDirectory(): void {
  cache = null;
  inflight = null;
  generation += 1;
}

export function useBrokerDirectory(user: User | null | undefined, enabled = true) {
  const uid = user?.uid ?? null;
  const [brokers, setBrokers] = useState<BrokerDirectoryEntry[]>(() => (cache && uid && cache.uid === uid ? cache.brokers : []));
  const [error, setError] = useState<string | null>(null);
  // Cuántas cargas terminaron (con o sin error): mientras no haya ninguna, se considera "cargando".
  const [settled, setSettled] = useState(() => !!(cache && uid && cache.uid === uid));
  // Recargas manuales en vuelo (el botón "Reintentar"/"Actualizar").
  const [reloading, setReloading] = useState(false);
  const [tick, setTick] = useState(0);
  const forceRef = useRef(false);

  useEffect(() => {
    if (!enabled || !user) return;
    let cancelled = false;
    const force = forceRef.current;
    forceRef.current = false;
    loadBrokerDirectory(user, force)
      .then((list) => {
        if (cancelled) return;
        setBrokers(list);
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "No se pudo cargar la lista de brokers.");
      })
      .finally(() => {
        if (cancelled) return;
        setSettled(true);
        setReloading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, user, tick]);

  const reload = useCallback(() => {
    forceRef.current = true;
    setReloading(true);
    setError(null);
    setTick((t) => t + 1);
  }, []);

  const loading = enabled && !!user && (!settled || reloading);
  return { brokers, loading, error, reload };
}
