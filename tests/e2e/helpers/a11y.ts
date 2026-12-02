import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';

const BLOCKING_IMPACTS = new Set(['serious', 'critical']);

/** WCAG 2.1 SC 1.4.3: the minimum contrast ratio for normal-size text. */
const AA_TEXT_CONTRAST = 4.5;

type AxeResults = Awaited<ReturnType<AxeBuilder['analyze']>>;
type AxeNode = AxeResults['incomplete'][number]['nodes'][number];
/** The part of axe's color-contrast check data we read (axe types `data` as any). */
type ContrastCheckData = { contrastRatio?: number } | null | undefined;

/** True when axe measured the node's text color as equal to its background (axe's "equalRatio"). */
const hasEqualContrast = (node: AxeNode) =>
  node.any.some((check) => (check.data as ContrastCheckData)?.contrastRatio === 1);

/** Fails the test on any serious or critical WCAG 2.1 A/AA violation (SC-007) or on invisible text. */
export async function expectNoA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();

  const blocking = results.violations
    .filter((v) => v.impact != null && BLOCKING_IMPACTS.has(v.impact))
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.map((n) => n.target.join(' ')),
    }));

  expect(blocking, 'serious or critical accessibility violations').toEqual([]);
  expectNoInvisibleText(results);
}

/**
 * Fails on text whose color equals its background. axe reports a 1:1 contrast as "incomplete" (it
 * assumes the text may be hidden on purpose), not as a violation, so a link colored the same as its
 * button background would otherwise pass.
 */
function expectNoInvisibleText(results: AxeResults): void {
  const invisibleText = results.incomplete
    .filter((r) => r.id === 'color-contrast')
    .flatMap((r) => r.nodes)
    .filter(hasEqualContrast)
    .map((n) => n.target.join(' '));

  expect(invisibleText, 'text with a 1:1 contrast ratio against its background').toEqual([]);
}

/**
 * The WCAG contrast ratio between an element's text color and the first non-transparent background
 * behind it (the element's own or an ancestor's). Our backgrounds are opaque color tokens, so it
 * does not blend semi-transparent layers.
 */
async function textContrastRatio(locator: Locator): Promise<number> {
  return locator.evaluate((el) => {
    type Rgb = [number, number, number];
    const parse = (css: string): { rgb: Rgb; alpha: number } => {
      const parts = css.match(/^rgba?\(([^)]+)\)$/)?.[1]?.split(/[\s,/]+/).filter(Boolean).map(Number);
      if (!parts || parts.length < 3 || parts.some(Number.isNaN)) throw new Error(`Unexpected color format: ${css}`);
      const [r = 0, g = 0, b = 0, alpha = 1] = parts;
      return { rgb: [r, g, b], alpha };
    };
    // Relative luminance as defined by WCAG 2.1: https://www.w3.org/TR/WCAG21/#dfn-relative-luminance
    const channel = (c: number) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

    // When no element paints a background, the browser canvas shows through, which is white.
    const CANVAS_WHITE: Rgb = [255, 255, 255];
    let background = CANVAS_WHITE;
    for (let node: Element | null = el; node; node = node.parentElement) {
      const candidate = parse(getComputedStyle(node).backgroundColor);
      if (candidate.alpha > 0) {
        background = candidate.rgb;
        break;
      }
    }

    const fg = luminance(parse(getComputedStyle(el).color).rgb);
    const bg = luminance(background);
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
}

/** Fails unless the element's text meets WCAG AA contrast (4.5:1) against its background. */
export async function expectReadableText(locator: Locator, label: string): Promise<void> {
  expect(await textContrastRatio(locator), `${label}: text contrast ratio`).toBeGreaterThanOrEqual(AA_TEXT_CONTRAST);
}
