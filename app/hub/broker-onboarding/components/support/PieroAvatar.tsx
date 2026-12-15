"use client";

import { useId } from "react";

// Piero — el personaje del asistente de IA de E360 (diseñado por el equipo de
// E360; ilustración vectorial propia, no una foto). Busto circular listo para
// usarse como avatar: botón flotante, encabezado del chat y burbujas.
//
// Cada instancia usa IDs de gradiente/filtro únicos (useId) — con varias copias
// en pantalla a la vez (botón + encabezado + mensajes), IDs repetidos hacen que
// el navegador resuelva todos contra la primera copia del documento, y si esa
// queda oculta o desmontada el relleno desaparece en las demás.
//
// El parpadeo vive en app/globals.css (.piero-eyes) y respeta
// prefers-reduced-motion.

interface PieroAvatarProps {
  size?: number;
  className?: string;
}

export default function PieroAvatar({ size = 40, className = "" }: PieroAvatarProps) {
  const uid = useId().replace(/:/g, "");
  const id = (name: string) => `${uid}-${name}`;
  const ref = (name: string) => `url(#${id(name)})`;
  // La textura de piel (feTurbulence) es costosa y imperceptible en tamaños
  // chicos — solo se aplica a partir de 64px.
  const textured = size >= 64;
  const tex = textured ? ref("tex") : undefined;

  return (
    <span
      role="img"
      aria-label="Piero, asistente de IA de E360"
      className={`inline-block shrink-0 overflow-hidden rounded-full bg-gradient-to-br from-cyan-500/40 to-blue-700/50 ring-1 ring-cyan-400/40 ${className}`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="14 2 92 92" width="100%" height="100%" aria-hidden="true">
        <defs>
          <linearGradient id={id("fab")} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#2b313b" />
            <stop offset=".55" stopColor="#14181e" />
            <stop offset="1" stopColor="#0a0c10" />
          </linearGradient>
          <radialGradient id={id("skin")} cx=".42" cy=".3" r=".8">
            <stop offset="0" stopColor="#b57a52" />
            <stop offset=".6" stopColor="#9a6643" />
            <stop offset="1" stopColor="#744730" />
          </radialGradient>
          <linearGradient id={id("skin2")} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8a5a3c" />
            <stop offset=".5" stopColor="#a06c48" />
            <stop offset="1" stopColor="#7a4d33" />
          </linearGradient>
          <pattern id={id("hair")} width="3.6" height="3.6" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">
            <path d="M0 3.6 L.9 0 M1.8 3.6 L2.7 0" stroke="#3c2e27" strokeWidth=".5" />
          </pattern>
          {textured && (
            <filter id={id("tex")} x="0" y="0" width="100%" height="100%">
              <feTurbulence type="fractalNoise" baseFrequency="1.3" numOctaves="2" seed="4" result="n" />
              <feColorMatrix in="n" type="matrix" values="0 0 0 0 .22  0 0 0 0 .12  0 0 0 0 .06  0 0 0 .55 0" result="n2" />
              <feComposite in="n2" in2="SourceGraphic" operator="in" result="n3" />
              <feMerge>
                <feMergeNode in="SourceGraphic" />
                <feMergeNode in="n3" />
              </feMerge>
            </filter>
          )}
        </defs>

        {/* torso: polo negro con el logo de Emprende 360 */}
        <path d="M22 96 Q28 86 46 84 L74 84 Q92 86 98 96 Q99 110 87 121 Q84 128 82 134 L38 134 Q36 128 33 121 Q21 110 22 96Z" fill={ref("fab")} />
        <path d="M34 106 Q47 113 58 107 M86 106 Q73 113 62 107" fill="none" stroke="#2c323c" strokeWidth="1.4" strokeLinecap="round" />

        {/* cuello en V y cuello del polo */}
        <g filter={tex}>
          <path d="M49 62 L49 78 L52 84 L60 99 L68 84 L71 78 L71 62Z" fill={ref("skin2")} />
        </g>
        <path d="M43 82 L60 101 L55 102 L39 88Z" fill="#1c2027" stroke="#3b424e" strokeWidth=".9" strokeLinejoin="round" />
        <path d="M77 82 L60 101 L65 102 L81 88Z" fill="#1c2027" stroke="#3b424e" strokeWidth=".9" strokeLinejoin="round" />
        <path d="M49 80 Q60 88 71 80" fill="none" stroke="#5f3b27" strokeWidth="1.2" opacity=".35" />

        {/* orejas y cabeza */}
        <g filter={tex}>
          <ellipse cx="33" cy="40" rx="4.6" ry="7.4" fill="#8a5a3c" />
          <ellipse cx="87" cy="40" rx="4.6" ry="7.4" fill="#8a5a3c" />
          <ellipse cx="60" cy="36" rx="27" ry="31" fill={ref("skin")} />
        </g>
        <path d="M32 38 Q31 42 33 46 M88 38 Q89 42 87 46" fill="none" stroke="#5f3b27" strokeWidth="1.2" opacity=".6" />
        <ellipse cx="51" cy="11" rx="11" ry="4.4" fill="#fff" opacity=".3" transform="rotate(-14 51 11)" />
        <path d="M47 17 Q60 13 73 17" fill="none" stroke="#6b4129" strokeWidth=".9" opacity=".3" />
        <ellipse cx="44" cy="45" rx="6" ry="3.2" fill="#d09068" opacity=".35" />
        <ellipse cx="76" cy="45" rx="6" ry="3.2" fill="#d09068" opacity=".35" />

        {/* barba */}
        <path d="M33 42 C31 64 42 80 60 80 C78 80 89 64 87 42 C84 52 78 54 60 54 C42 54 36 52 33 42Z" fill="#1a1210" />
        <path d="M33 42 C31 64 42 80 60 80 C78 80 89 64 87 42 C84 52 78 54 60 54 C42 54 36 52 33 42Z" fill={ref("hair")} opacity=".85" />
        <path d="M38 58 Q46 72 54 77 M82 58 Q74 72 66 77 M46 60 Q50 70 56 78 M74 60 Q70 70 64 78 M60 70 L60 79" fill="none" stroke="#33261f" strokeWidth=".7" opacity=".9" />

        {/* nariz */}
        <path d="M60 34 Q56 46 54 51 Q60 55 66 51 Q64 46 60 34Z" fill="#7c4c31" opacity=".45" />
        <ellipse cx="60" cy="49.5" rx="3" ry="2" fill="#c48560" opacity=".5" />
        <ellipse cx="56.4" cy="52" rx="1.7" ry="1" fill="#3f2316" />
        <ellipse cx="63.6" cy="52" rx="1.7" ry="1" fill="#3f2316" />

        {/* bigote y sonrisa */}
        <path d="M44 56 C50 50 56 54 60 54 C64 54 70 50 76 56 C72 62 66 59 60 59 C54 59 48 62 44 56Z" fill="#120c0a" />
        <path d="M47 60 Q60 64.5 73 60 Q71 72.5 60 73.5 Q49 72.5 47 60Z" fill="#fdfdfd" stroke="#3a1d14" strokeWidth="1" strokeLinejoin="round" />
        <path d="M53 62 L53.4 71 M60 63 L60 72.6 M67 62 L66.6 71" stroke="#dcdfe3" strokeWidth=".6" fill="none" />
        <path d="M51 72.4 Q60 77 69 72.4" fill="none" stroke="#7a3b2d" strokeWidth="1.5" strokeLinecap="round" />

        {/* cejas y ojos (parpadean) */}
        <path d="M37 24 Q46 19 56 24 M64 24 Q74 19 83 24" fill="none" stroke="#150e0b" strokeWidth="3.2" strokeLinecap="round" />
        <g className="piero-eyes">
          <ellipse cx="46.5" cy="35.5" rx="5.2" ry="3.3" fill="#f4efe8" />
          <ellipse cx="73.5" cy="35.5" rx="5.2" ry="3.3" fill="#f4efe8" />
          <circle cx="47" cy="35.5" r="2.7" fill="#3a2418" />
          <circle cx="74" cy="35.5" r="2.7" fill="#3a2418" />
          <circle cx="47" cy="35.5" r="1.2" fill="#000" />
          <circle cx="74" cy="35.5" r="1.2" fill="#000" />
          <circle cx="48" cy="34.4" r=".8" fill="#fff" />
          <circle cx="75" cy="34.4" r=".8" fill="#fff" />
        </g>

        {/* lentes */}
        <rect x="36" y="27" width="21" height="17" rx="6" fill="#bcdcf0" fillOpacity=".32" stroke="#e8c98f" strokeWidth="3.4" />
        <rect x="63" y="27" width="21" height="17" rx="6" fill="#bcdcf0" fillOpacity=".32" stroke="#e8c98f" strokeWidth="3.4" />
        <rect x="36" y="27" width="21" height="17" rx="6" fill="none" stroke="#b78f4f" strokeWidth=".7" opacity=".6" />
        <rect x="63" y="27" width="21" height="17" rx="6" fill="none" stroke="#b78f4f" strokeWidth=".7" opacity=".6" />
        <path d="M40 30 L46 29 L41 39Z M67 30 L73 29 L68 39Z" fill="#fff" opacity=".4" />
        <path d="M57 33 q3 -3 6 0 M36 33 L31 36 M84 33 L89 36" fill="none" stroke="#e8c98f" strokeWidth="3" strokeLinecap="round" />
      </svg>
    </span>
  );
}
