"use client";

import { SUNDAY_NOTE, buildUpcomingClasses, dayName, shortDate, todayET } from "@/lib/class-schedule";
import { useUpcomingClasses } from "@/lib/use-upcoming-classes";

// Clases en vivo de los próximos días, con el tema real del calendario de JP.
// Los días sin calendario cargado muestran el horario semanal fijo de ese día
// (ver buildUpcomingClasses), así la lista nunca queda vacía ni incompleta.
export default function LiveClassesCard() {
  const { sessions, loading } = useUpcomingClasses(8);
  const today = todayET();

  if (loading) {
    return <p className="text-xs text-gray-500">Cargando horarios...</p>;
  }

  const list = buildUpcomingClasses(sessions, today, 8);
  const hasSunday = list.some((s) => dayName(s.date) === "Domingo" && s.status !== "no_class");

  return (
    <div className="text-xs text-gray-400 leading-relaxed">
      <p className="mb-2"><strong className="text-gray-300">Próximas clases en vivo (ET):</strong></p>
      <div className="space-y-1.5">
        {list.map((s) => {
          const noClass = s.status === "no_class";
          const isToday = s.date === today;
          return (
            <div
              key={s.id}
              className={`flex items-start gap-3 p-2.5 rounded-lg border ${
                isToday ? "bg-cyan-500/10 border-cyan-500/30" : "bg-[#05101F] border-gray-800"
              } ${noClass ? "opacity-60" : ""}`}
            >
              <div className="w-20 shrink-0">
                <p className="text-[11px] font-bold text-white">{isToday ? "Hoy" : dayName(s.date)}</p>
                <p className="text-[10px] text-gray-500">{shortDate(s.date)}</p>
              </div>
              <div className="min-w-0">
                <p className={`text-[12px] font-semibold ${noClass ? "text-gray-400" : "text-gray-200"}`}>
                  {noClass ? `Sin clase — ${s.title}` : s.title}
                </p>
                <p className="text-[10px] text-cyan-400/80">
                  {noClass ? "" : s.timeLabel}
                  {s.weekLabel && !noClass ? ` · ${s.weekLabel}` : ""}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      {hasSunday && <p className="mt-2 text-[11px] text-gray-500">{SUNDAY_NOTE}</p>}
    </div>
  );
}
