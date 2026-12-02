import {
  Heart,
  House,
  Link as LinkIcon,
  Mail,
  MessageCircle,
  Search,
  ShoppingBag,
  User,
  type LucideIcon,
} from "lucide-react"

import type { BottomNavConfig, BottomNavItem, BottomNavItemType } from "@/types/api"
import {
  Card,
  LinkField,
  RepeatableList,
  SelectField,
  SwitchField,
  TextField,
} from "./fields"

/** Máximo de botones (igual que en la API): más no caben en un celular. */
export const MAX_BOTTOM_NAV_ITEMS = 5

const TYPES: {
  value: BottomNavItemType
  label: string
  defaultLabel: string
  icon: LucideIcon
  hint: string
}[] = [
  { value: "home", label: "Inicio", defaultLabel: "Inicio", icon: House, hint: "Página principal." },
  { value: "shop", label: "Tienda", defaultLabel: "Tienda", icon: ShoppingBag, hint: "Catálogo completo." },
  { value: "search", label: "Buscar", defaultLabel: "Buscar", icon: Search, hint: "Abre la tienda con el buscador listo para escribir." },
  { value: "contact", label: "Contacto", defaultLabel: "Contacto", icon: Mail, hint: "Página de contacto (si está activa)." },
  { value: "whatsapp", label: "WhatsApp", defaultLabel: "WhatsApp", icon: MessageCircle, hint: "Chat con el WhatsApp de la tienda (se oculta si no hay número en Contacto y redes)." },
  { value: "account", label: "Cuenta", defaultLabel: "Cuenta", icon: User, hint: "Perfil del cliente; sin sesión, abre el inicio de sesión." },
  { value: "favorites", label: "Favoritos", defaultLabel: "Favoritos", icon: Heart, hint: "Diseños guardados por el cliente (con contador)." },
  { value: "link", label: "Enlace propio", defaultLabel: "Enlace", icon: LinkIcon, hint: "Cualquier página o URL." },
]
const META = Object.fromEntries(TYPES.map((t) => [t.value, t])) as Record<
  BottomNavItemType,
  (typeof TYPES)[number]
>

/** Vista previa en un "celular" con los botones tal como se verán. */
function Preview({ items }: { items: BottomNavItem[] }) {
  return (
    <div className="mx-auto w-full max-w-[320px] overflow-hidden rounded-[28px] border-4 border-neutral-900 bg-neutral-900">
      <div className="h-28 bg-gradient-to-b from-neutral-800 to-neutral-900" />
      <div
        className="grid border-t border-white/10 bg-black/90 px-1 pt-1.5 pb-3"
        style={{ gridTemplateColumns: `repeat(${Math.max(items.length, 1)}, minmax(0, 1fr))` }}
      >
        {items.map((item, i) => {
          const Icon = META[item.type].icon
          return (
            <div
              key={i}
              className={
                "flex flex-col items-center gap-0.5 py-1 " +
                (i === 0 ? "text-[#01b7bb]" : "text-white/70")
              }
            >
              <Icon className="size-5" strokeWidth={1.7} />
              <span className="max-w-full truncate text-[10px]">
                {item.label || META[item.type].defaultLabel}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Barra de navegación inferior: solo en celular, oculta en la ficha de
 * producto (allí va la barra de compra). Hasta 5 botones reordenables.
 */
export function BottomNavEditor({
  value,
  onChange,
}: {
  value: BottomNavConfig
  onChange: (value: BottomNavConfig) => void
}) {
  const set = <K extends keyof BottomNavConfig>(key: K, v: BottomNavConfig[K]) =>
    onChange({ ...value, [key]: v })

  return (
    <div className="flex flex-col gap-4">
      <Card
        title="Barra inferior"
        description="Botones fijos en la parte de abajo, solo en celulares. No aparece en la ficha de producto, donde está la barra de compra."
      >
        <SwitchField
          label="Mostrar la barra inferior"
          checked={value.enabled}
          onChange={(v) => set("enabled", v)}
        />
        <SwitchField
          label="Esconder al bajar"
          description="Se oculta al desplazarse hacia abajo y reaparece al subir, para dejar más espacio al contenido. Si el encabezado también lo tiene, se mueven juntos."
          checked={value.hideOnScroll}
          onChange={(v) => set("hideOnScroll", v)}
        />
      </Card>

      {value.enabled && (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <Card
            title="Botones"
            description={`De 2 a ${MAX_BOTTOM_NAV_ITEMS}. Arrastra para ordenarlos; el primero suele ser Inicio.`}
          >
            <RepeatableList
              items={value.items}
              onChange={(items) => set("items", items)}
              max={MAX_BOTTOM_NAV_ITEMS}
              itemLabel="botón"
              itemTitle={(item) => item.label || META[item.type].defaultLabel}
              addLabel="Añadir botón"
              emptyLabel="Sin botones: la barra no se mostrará."
              createItem={() => {
                // Propone el primer tipo que aún no esté en la barra.
                const used = new Set(value.items.map((i) => i.type))
                const next = TYPES.find((t) => t.value !== "link" && !used.has(t.value)) ?? META.link
                return { type: next.value, label: next.defaultLabel, url: "" }
              }}
              renderItem={(item, update) => (
                <div className="flex flex-col gap-3">
                  <SelectField
                    label="Destino"
                    value={item.type}
                    options={TYPES.map((t) => ({ value: t.value, label: t.label }))}
                    onChange={(type) =>
                      update({
                        type,
                        // Si el texto era el por defecto, lo cambia con el destino.
                        label:
                          !item.label || item.label === META[item.type].defaultLabel
                            ? META[type].defaultLabel
                            : item.label,
                        url: type === "link" ? item.url : "",
                      })
                    }
                    hint={META[item.type].hint}
                  />
                  <TextField
                    label="Texto"
                    value={item.label}
                    onChange={(label) => update({ label })}
                    maxLength={20}
                    placeholder={META[item.type].defaultLabel}
                  />
                  {item.type === "link" && (
                    <LinkField
                      label="Destino del enlace"
                      value={item.url}
                      onChange={(url) => update({ url })}
                    />
                  )}
                </div>
              )}
            />
          </Card>
          <Card title="Vista previa" description="Así se verá en un celular.">
            <Preview items={value.items} />
          </Card>
        </div>
      )}
    </div>
  )
}
