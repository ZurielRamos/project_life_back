import type { IntegrationsConfig } from "@/types/api"

import { Card, TextField } from "./fields"

interface Props {
  value: IntegrationsConfig
  onChange: (value: IntegrationsConfig) => void
}

/** Medición y verificación con servicios externos. */
export function IntegrationsEditor({ value, onChange }: Props) {
  const set = (patch: Partial<IntegrationsConfig>) =>
    onChange({ ...value, ...patch })

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Google Tag Manager"
        description="Es la única vía para cargar analítica y publicidad (Google Analytics, Meta Pixel, etc.). Se carga en todas las páginas sin bloquear el render."
      >
        <TextField
          label="ID del contenedor"
          value={value.googleTagManagerId ?? ""}
          onChange={(googleTagManagerId) => set({ googleTagManagerId })}
          placeholder="GTM-XXXXXXX"
          maxLength={20}
          hint="Lo encuentras en tagmanager.google.com. Configura Analytics, Pixel y demás etiquetas dentro del contenedor."
        />
      </Card>
      <Card
        title="Verificación del sitio"
        description="Para demostrar a Google que eres el dueño de la tienda."
      >
        <TextField
          label="Google Search Console (código de verificación)"
          value={value.googleSiteVerification}
          onChange={(googleSiteVerification) => set({ googleSiteVerification })}
          placeholder="Código de la etiqueta meta"
          maxLength={100}
          hint="Copia solo el valor de content de la etiqueta meta google-site-verification."
        />
      </Card>

      <p className="text-xs text-neutral-500">
        Si usas analítica o publicidad, recuerda informar el uso de cookies y
        cumplir la normativa de privacidad de tu país en una página de
        políticas.
      </p>
    </div>
  )
}
