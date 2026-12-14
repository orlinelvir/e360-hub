"use client";

import { useEffect, useState } from "react";
import { addDays, todayET, type ClassSession } from "@/lib/class-schedule";

// Próximas clases en vivo (desde hoy, hora del Este) leídas del calendario que
// carga el staff. Si no hay nada cargado o falla la lectura, devuelve lista
// vacía y quien lo usa muestra el horario semanal fijo de respaldo — el
// calendario nunca debe dejar una pantalla vacía ni romperla.
export function useUpcomingClasses(days = 8): { sessions: ClassSession[]; loading: boolean } {
  const [state, setState] = useState<{ sessions: ClassSession[]; loading: boolean }>({ sessions: [], loading: true });

  useEffect(() => {
    let cancelled = false;
    const from = todayET();
    fetch(`/api/class-schedule?from=${from}&to=${addDays(from, days - 1)}`)
      .then((res) => (res.ok ? res.json() : { sessions: [] }))
      .then((data) => {
        if (!cancelled) setState({ sessions: Array.isArray(data.sessions) ? data.sessions : [], loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ sessions: [], loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  return state;
}
