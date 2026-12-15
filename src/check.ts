import { readdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

import type { AstroIntegration, FontProvider } from "astro";

import { missingCodePoints, pageCodePoints } from "./core/scan.ts";
import type { FamilyOptions } from "./core/sources.ts";
import { GlyphcutError } from "./core/subset.ts";
import { formatPoint, glyphSet } from "./core/text.ts";
import type { TextOptions } from "./core/text.ts";
import { setLogger } from "./provider.ts";

export type CheckOptions = {
  strict?: boolean;
  /** Characters to ignore on every page, or per page path. The `"*"` key means every page. */
  ignore?: string | Record<string, string>;
};

/** Warns about page characters that are not in the glyph set of `provider`. */
export function glyphcutCheck(
  provider: FontProvider<FamilyOptions>,
  options?: CheckOptions,
): AstroIntegration {
  const text = provider.config?.["text"] as TextOptions | undefined;
  if (provider.name !== "glyphcut" || !text) {
    throw new GlyphcutError("glyphcutCheck needs a provider from glyphcut().");
  }
  return checkIntegration(provider, glyphSet(text), options);
}

function checkIntegration(
  provider: FontProvider<FamilyOptions>,
  glyphs: string,
  options: CheckOptions = {},
): AstroIntegration {
  const ignore = typeof options.ignore === "string" ? { "*": options.ignore } : options.ignore;
  return {
    name: "glyphcut",
    hooks: {
      // This hook runs before Astro resolves the fonts, also in astro dev.
      "astro:config:setup": ({ logger }) => {
        setLogger(provider, logger);
      },
      "astro:build:done": async ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const pages = new Map<string, Set<number>>();
        for (const file of await readdir(root, { recursive: true })) {
          if (!file.endsWith(".html")) continue;
          const page = file.split(sep).join("/");
          const points = pageCodePoints(await readFile(join(root, file), "utf8"));
          for (const char of (ignore?.["*"] ?? "") + (ignore?.[page] ?? "")) {
            points.delete(char.codePointAt(0)!);
          }
          pages.set(page, points);
        }
        for (const page of Object.keys(ignore ?? {})) {
          if (page !== "*" && !pages.has(page)) logger.warn(`ignore: there is no page "${page}"`);
        }

        const missing = missingCodePoints(pages, glyphs);
        if (missing.size === 0) {
          const count = pages.size === 1 ? "1 page" : `${pages.size} pages`;
          logger.info(
            `all characters of ${count} are in the glyph set${ignore ? " or ignored" : ""}`,
          );
          return;
        }
        for (const [point, names] of missing) {
          const more = names.length > 2 ? ` and ${names.length - 2} more` : "";
          logger.warn(
            `"${String.fromCodePoint(point)}" (${formatPoint(point)}) is not in the glyph set: ${names.slice(0, 2).join(", ")}${more}`,
          );
        }
        if (options.strict) {
          const count = missing.size === 1 ? "1 character is" : `${missing.size} characters are`;
          throw new GlyphcutError(`${count} not in the glyph set. See the warnings above.`);
        }
      },
    },
  };
}
