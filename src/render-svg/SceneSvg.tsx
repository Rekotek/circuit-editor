import { memo, type CSSProperties, type ReactElement } from 'react';
import {
  hmmToMm,
  textOutlines,
  type Matrix,
  type FontSet,
  type Prim,
  type Scene,
  type Stroke,
  type TextPrim,
} from '../scene/index.ts';
import { CSS_FONT_FEATURES, FONT_STYLE, FONT_WEIGHT, SVG_FONT_FAMILY } from './font-face.ts';

/**
 * How text reaches the screen (ADR-006):
 * - 'outline': glyph outlines placed at the laid-out positions — the chosen mode;
 * - 'font':    one SVG <text> per line through @font-face, the browser shapes it — comparison only.
 */
export type TextMode = 'font' | 'outline';

const TEXT_STYLE: CSSProperties = {
  fontFamily: `'${SVG_FONT_FAMILY}'`,
  whiteSpace: 'pre',
  ...CSS_FONT_FEATURES,
  // Keep the browser from adjusting glyph positions or sizes on its own.
  textRendering: 'geometricPrecision',
  fontSynthesis: 'none',
  letterSpacing: 0,
  wordSpacing: 0,
};

const svgMatrix = (m: Matrix): string => `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;

const svgGray = (g: number): string =>
  g === 0
    ? 'black'
    : `rgb(${Array(3)
        .fill(Math.round(g * 255))
        .join(' ')})`;

/** Fill and stroke attributes of a shape. */
function paintProps(filled: boolean, s: Stroke | undefined): Record<string, string | number> {
  return {
    fill: filled ? 'black' : 'none',
    ...(s
      ? {
          stroke: svgGray(s.gray ?? 0),
          strokeWidth: s.width,
          strokeLinecap: s.cap,
          strokeLinejoin: 'round',
          ...(s.dash ? { strokeDasharray: s.dash.join(' ') } : {}),
        }
      : { stroke: 'none' }),
  };
}

function TextFont({ t }: { t: TextPrim }): ReactElement {
  return (
    <text
      x={t.origin.x}
      y={t.origin.y}
      fontSize={t.size}
      {...(t.vertical ? { transform: `rotate(-90 ${t.origin.x} ${t.origin.y})` } : {})}
      fontWeight={FONT_WEIGHT[t.font]}
      fontStyle={FONT_STYLE[t.font]}
      style={TEXT_STYLE}
      data-line-width={t.line.width}
      data-glyph-x={t.line.glyphs.map((g) => g.x).join(' ')}
    >
      {t.line.text}
    </text>
  );
}

function TextOutline({ t, fonts }: { t: TextPrim; fonts: FontSet }): ReactElement {
  return (
    <g data-line-width={t.line.width} data-text={t.line.text}>
      {textOutlines(fonts, t).map((g, i) =>
        g.d ? <path key={i} d={g.d} transform={svgMatrix(g.transform)} /> : null,
      )}
    </g>
  );
}

function renderPrim(p: Prim, key: number, mode: TextMode, fonts: FontSet): ReactElement {
  switch (p.kind) {
    case 'line':
      return (
        <line
          key={key}
          x1={p.from.x}
          y1={p.from.y}
          x2={p.to.x}
          y2={p.to.y}
          {...paintProps(false, p.stroke)}
        />
      );
    case 'polyline': {
      const Tag = p.closed ? 'polygon' : 'polyline';
      return (
        <Tag
          key={key}
          points={p.points.map((q) => `${q.x},${q.y}`).join(' ')}
          {...paintProps(false, p.stroke)}
        />
      );
    }
    case 'circle':
      return (
        <circle
          key={key}
          cx={p.center.x}
          cy={p.center.y}
          r={p.r}
          {...paintProps(p.fill, p.stroke)}
        />
      );
    case 'rect':
      return (
        <rect
          key={key}
          x={p.x}
          y={p.y}
          width={p.w}
          height={p.h}
          {...paintProps(p.fill, p.stroke)}
        />
      );
    case 'text':
      return mode === 'font' ? (
        <TextFont key={key} t={p} />
      ) : (
        <TextOutline key={key} t={p} fonts={fonts} />
      );
    case 'group':
      return (
        <g key={key} transform={svgMatrix(p.transform)}>
          {p.children.map((c, i) => renderPrim(c, i, mode, fonts))}
        </g>
      );
  }
}

/** Scene primitives inside a parent <g> (the editor canvas puts its own transform around them). */
export const ScenePrims = memo(function ScenePrims({
  items,
  fonts,
}: {
  items: readonly Prim[];
  fonts: FontSet;
}): ReactElement {
  return <>{items.map((p, i) => renderPrim(p, i, 'outline', fonts))}</>;
});

export interface SceneSvgProps {
  readonly scene: Scene;
  readonly fonts: FontSet;
  readonly textMode: TextMode;
  /** On-screen size: CSS pixels per millimetre. Absent = physical size in mm. */
  readonly pxPerMm?: number;
  readonly className?: string;
  readonly testId?: string;
}

/** The scene as SVG. viewBox in hundredths of a mm, so the geometry is the same numbers as in the PDF. */
export const SceneSvg = memo(function SceneSvg({
  scene,
  fonts,
  textMode,
  pxPerMm,
  className,
  testId,
}: SceneSvgProps): ReactElement {
  const w = hmmToMm(scene.width);
  const h = hmmToMm(scene.height);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${scene.width} ${scene.height}`}
      width={pxPerMm ? w * pxPerMm : `${w}mm`}
      height={pxPerMm ? h * pxPerMm : `${h}mm`}
      className={className}
      data-testid={testId}
      data-text-mode={textMode}
    >
      <rect x={0} y={0} width={scene.width} height={scene.height} fill="white" />
      {scene.items.map((p, i) => renderPrim(p, i, textMode, fonts))}
    </svg>
  );
});
