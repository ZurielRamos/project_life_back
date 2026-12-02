import {
  Injectable,
  InternalServerErrorException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Agent, fetch } from 'undici';

/**
 * Conexión persistente con OpenRouter. El fetch de Node cierra la conexión
 * tras ~4 s sin uso y cada búsqueda nueva pagaba de nuevo TCP+TLS
 * (~150 ms medidos: ~330 ms con conexión viva frente a ~500 ms sin ella).
 */
const openRouterAgent = new Agent({
  keepAliveTimeout: 60_000,
  keepAliveMaxTimeout: 10 * 60_000,
  connections: 16,
});
/** Aviso ligero para que la conexión no se cierre entre búsquedas. */
const KEEP_WARM_MS = 45_000;

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

/**
 * Modelo de texto/visión por defecto (OPENROUTER_TEXT_MODEL lo cambia).
 * google/gemini-2.5-flash fue retirado de OpenRouter (404).
 */
const DEFAULT_TEXT_MODEL = 'google/gemini-3.8-flash';

/** Contexto para generar el SEO de un diseño. */
export interface SeoGenerationInput {
  productName: string;
  productCategory?: string | null;
  productDescription?: string | null;
  /** URL de una imagen del render para que el modelo "vea" el diseño. */
  imageUrl?: string | null;
  /**
   * Referencias del usuario para guiar la generación (p. ej. personajes,
   * temática, estilo) cuando la imagen no basta.
   */
  hints?: string | null;
}

/** SEO generado por la IA (todo en español). */
export interface GeneratedSeo {
  title: string;
  slug: string;
  metaTitle: string;
  metaDescription: string;
  description: string;
  keywords: string[];
}

@Injectable()
export class AiService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiService.name);
  private keepWarm: NodeJS.Timeout | null = null;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit(): void {
    if (!this.configService.get<string>('OPENROUTER_API_KEY')) return;
    const ping = () =>
      fetch(`${OPENROUTER_BASE}/key`, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        dispatcher: openRouterAgent,
      })
        .then((r) => r.body?.cancel())
        .catch(() => undefined);
    void ping(); // abre la conexión antes de la primera búsqueda
    this.keepWarm = setInterval(ping, KEEP_WARM_MS);
    this.keepWarm.unref();
  }

  onModuleDestroy(): void {
    if (this.keepWarm) clearInterval(this.keepWarm);
  }

  private get apiKey(): string {
    const key = this.configService.get<string>('OPENROUTER_API_KEY');
    if (!key) {
      throw new InternalServerErrorException(
        'OPENROUTER_API_KEY no está configurada',
      );
    }
    return key;
  }

  /**
   * Genera título, descripción y metadatos SEO en español a partir del
   * producto y una imagen del render. Devuelve JSON estructurado.
   */
  async generateSeo(input: SeoGenerationInput): Promise<GeneratedSeo> {
    const model =
      this.configService.get<string>('OPENROUTER_TEXT_MODEL') ??
      DEFAULT_TEXT_MODEL;

    const system =
      'Eres un experto en e-commerce y SEO para una tienda de ropa. ' +
      'Generas contenido SIEMPRE en español, optimizado para buscadores ' +
      'y motores de IA. Respondes ÚNICAMENTE con un objeto JSON válido, ' +
      'sin texto adicional ni markdown.';

    const instructions = [
      'A partir del producto y la imagen del diseño, genera un JSON con:',
      '- "title": título comercial atractivo (máx 70 caracteres).',
      '- "slug": slug en minúsculas, sin acentos, separado por guiones.',
      '- "metaTitle": meta title SEO (máx 60 caracteres).',
      '- "metaDescription": meta description SEO (máx 160 caracteres).',
      '- "description": descripción larga enfocada en SEO (2-4 frases), ' +
        'que describa el diseño y el producto de forma persuasiva.',
      '- "keywords": arreglo de 5 a 10 palabras clave relevantes.',
      'Todo el texto en español. Responde solo el JSON.',
      '',
      `Producto: ${input.productName}`,
      input.productCategory ? `Categoría: ${input.productCategory}` : '',
      input.productDescription
        ? `Descripción del producto: ${input.productDescription}`
        : '',
      input.hints
        ? `\nReferencias del usuario sobre el diseño (tenlas MUY en cuenta, ` +
          `priorízalas sobre lo que infieras de la imagen): ${input.hints}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    // Contenido del mensaje: texto + imagen (si hay) para visión.
    const userContent: unknown[] = [{ type: 'text', text: instructions }];
    if (input.imageUrl) {
      userContent.push({
        type: 'image_url',
        image_url: { url: input.imageUrl },
      });
    }

    const body = {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userContent },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.7,
    };

    const raw = await this.chatCompletion(body);
    const parsed = this.parseJson(raw);

    return {
      title: String(parsed.title ?? input.productName).slice(0, 120),
      slug: this.normalizeSlug(
        String(parsed.slug ?? parsed.title ?? input.productName),
      ),
      metaTitle: String(parsed.metaTitle ?? parsed.title ?? '').slice(0, 70),
      metaDescription: String(parsed.metaDescription ?? '').slice(0, 200),
      description: String(parsed.description ?? ''),
      keywords: Array.isArray(parsed.keywords)
        ? parsed.keywords.map((k: unknown) => String(k)).slice(0, 15)
        : [],
    };
  }

  /**
   * Ordena colores de prenda de mejor a peor para un diseño, mirando la
   * imagen. Recibe el contraste ya calculado como apoyo. Devuelve los ids
   * en orden (puede omitir o inventar ids: el llamador lo valida).
   */
  async rankGarmentColors(input: {
    imageUrl: string;
    productName: string;
    colors: { id: string; name: string; hex: string; contrast: number }[];
  }): Promise<string[]> {
    const model =
      this.configService.get<string>('OPENROUTER_TEXT_MODEL') ??
      DEFAULT_TEXT_MODEL;
    const list = input.colors
      .map(
        (c) =>
          `- id: ${c.id} | ${c.name} | ${c.hex} | contraste calculado: ${c.contrast}/100`,
      )
      .join('\n');
    const instructions = [
      `La imagen es un diseño que se estampará sobre "${input.productName}".`,
      'Ordena TODOS los colores de prenda de la lista, del que mejor le queda al diseño al que peor.',
      'Prioriza que el diseño se vea y se lea bien (contraste), y después la armonía de colores y el atractivo comercial.',
      'El "contraste calculado" mide cuánto del diseño se distingue sobre ese color; úsalo como apoyo.',
      'Colores disponibles:',
      list,
      'Responde SOLO con JSON: {"order": ["id1", "id2", ...]} usando exactamente los ids dados.',
    ].join('\n');
    const raw = await this.chatCompletion({
      model,
      messages: [
        {
          role: 'system',
          content:
            'Eres un diseñador experto en estampado textil. Respondes ÚNICAMENTE con JSON válido.',
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: instructions },
            { type: 'image_url', image_url: { url: input.imageUrl } },
          ],
        },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2,
    });
    const parsed = this.parseJson(raw);
    return Array.isArray(parsed.order)
      ? parsed.order.map((id: unknown) => String(id))
      : [];
  }

  /**
   * Elige 1-3 colecciones temáticas para un diseño. Prefiere las existentes
   * y solo propone nuevas si ninguna encaja. Devuelve nombres (el llamador
   * los normaliza y crea las que falten).
   */
  async suggestCollections(input: {
    title: string;
    description: string;
    keywords: string[];
    productName: string;
    existing: string[];
  }): Promise<string[]> {
    const model =
      this.configService.get<string>('OPENROUTER_TEXT_MODEL') ??
      DEFAULT_TEXT_MODEL;
    const instructions = [
      'Clasifica este diseño estampado en colecciones temáticas para una tienda de ropa.',
      `Prenda: ${input.productName}`,
      `Título: ${input.title}`,
      `Descripción: ${input.description.slice(0, 1200)}`,
      `Palabras clave: ${input.keywords.join(', ')}`,
      '',
      'Colecciones existentes (úsalas si encajan, con el nombre EXACTO):',
      input.existing.length ? input.existing.join(' | ') : '(ninguna todavía)',
      '',
      'Reglas:',
      '- Devuelve de 1 a 3 colecciones, de la más a la menos relevante.',
      '- Prefiere SIEMPRE una existente. Crea una nueva solo si ninguna encaja.',
      '- Las nuevas deben ser temas amplios y reutilizables (franquicia, universo, temática o estilo), p. ej. "Star Wars", "Superhéroes", "Mascotas", "Anime", "Mitología", "Frases", "Naturaleza". Nunca el nombre del diseño ni de la prenda.',
      '- Nombres cortos (1-3 palabras), en español salvo nombres propios.',
      'Responde SOLO con JSON: {"collections": ["...", "..."]}',
    ].join('\n');
    const raw = await this.chatCompletion({
      model,
      messages: [
        {
          role: 'system',
          content:
            'Eres un curador de catálogo de e-commerce. Respondes ÚNICAMENTE con JSON válido.',
        },
        { role: 'user', content: instructions },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.2,
    });
    const parsed = this.parseJson(raw);
    return Array.isArray(parsed.collections)
      ? parsed.collections
          .map((c: unknown) => String(c).trim())
          .filter(Boolean)
          .slice(0, 3)
      : [];
  }

  /** Genera el embedding (1536 dims) de un texto. */
  async embed(text: string): Promise<number[]> {
    const model =
      this.configService.get<string>('OPENROUTER_EMBEDDING_MODEL') ??
      'openai/text-embedding-3-small';

    const response = await fetch(`${OPENROUTER_BASE}/embeddings`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model, input: text }),
      dispatcher: openRouterAgent,
    });

    if (!response.ok) {
      const detail = await response.text();
      this.logger.error(`Error de embeddings OpenRouter: ${detail}`);
      throw new InternalServerErrorException(
        'No se pudo generar el embedding',
      );
    }

    const data = (await response.json()) as {
      data?: { embedding?: number[] }[];
    };
    const embedding = data.data?.[0]?.embedding;
    if (!embedding || embedding.length === 0) {
      throw new InternalServerErrorException(
        'La respuesta de embeddings vino vacía',
      );
    }
    return embedding;
  }

  /** Llama al chat completion de OpenRouter y devuelve el texto del mensaje. */
  private async chatCompletion(body: unknown): Promise<string> {
    const response = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      dispatcher: openRouterAgent,
    });

    if (!response.ok) {
      const detail = await response.text();
      this.logger.error(`Error de OpenRouter: ${detail}`);
      throw new InternalServerErrorException(
        'No se pudo generar el contenido con IA',
      );
    }

    const data = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    return data.choices?.[0]?.message?.content ?? '';
  }

  /** Parsea JSON tolerando que venga envuelto en ```json ... ```. */
  private parseJson(raw: string): Record<string, unknown> {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?/i, '')
      .replace(/```$/, '')
      .trim();
    try {
      return JSON.parse(cleaned) as Record<string, unknown>;
    } catch {
      this.logger.warn(`No se pudo parsear el JSON de la IA: ${raw}`);
      return {};
    }
  }

  /** Normaliza un slug: minúsculas, sin acentos, guiones. */
  private normalizeSlug(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120);
  }
}
