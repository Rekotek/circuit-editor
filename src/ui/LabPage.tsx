import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { LAB_PDFS } from '../lab/lab-pdfs.ts';
import { formatMm, labScene } from '../lab/lab-scene.ts';
import {
  FONT_STYLE,
  FONT_WEIGHT,
  fontFaceCss,
  SceneSvg,
  SVG_FONT_FAMILY,
  type TextMode,
} from '../render-svg/index.ts';
import type { FontId, FontSet, Scene } from '../scene/index.ts';
import { FONT_URLS, loadFonts } from './fonts.ts';
import { measureSvgText, type MeasureReport } from './measure.ts';
import { ui } from './strings.ts';

/** Screen scale of the preview: CSS px per mm. */
const PX_PER_MM = 4;

function download(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function useFonts(): { fonts?: FontSet; error?: string } {
  const [state, setState] = useState<{ fonts?: FontSet; error?: string }>({});
  useEffect(() => {
    let live = true;
    loadFonts().then(
      (fonts) => live && setState({ fonts }),
      (e: unknown) => live && setState({ error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

export function LabPage(): ReactElement {
  const { fonts, error } = useFonts();
  if (error) return <p className="error">{`${ui.fontError}: ${error}`}</p>;
  if (!fonts) return <p>{ui.loadingFonts}</p>;
  return <Lab fonts={fonts} />;
}

const TEXT_MODES: readonly TextMode[] = ['outline', 'font'];
const BASES = [35, 70] as const;

function Lab({ fonts }: { fonts: FontSet }): ReactElement {
  const [mode, setMode] = useState<TextMode>('outline');
  const [base, setBase] = useState<number>(BASES[0]);
  const [busy, setBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string>();
  // Keyed by scene: a result for another base thickness is never shown.
  const [measured, setMeasured] = useState<{
    scene: Scene;
    report?: MeasureReport;
    error?: string;
  }>();
  const svgHost = useRef<HTMLDivElement>(null);
  const scene = useMemo(() => labScene(fonts, base), [fonts, base]);
  const css = useMemo(() => fontFaceCss(FONT_URLS), []);

  // Measure the <text> mode once the web font is loaded.
  useEffect(() => {
    if (mode !== 'font') return;
    let live = true;
    // fonts.ready can resolve before the <text> nodes start the download: load every face explicitly.
    const loads = (Object.keys(FONT_WEIGHT) as FontId[]).map((id) =>
      document.fonts.load(`${FONT_STYLE[id]} ${FONT_WEIGHT[id]} 16px '${SVG_FONT_FAMILY}'`),
    );
    Promise.all(loads).then(
      () => {
        const svg = svgHost.current?.querySelector('svg');
        if (live && svg) setMeasured({ scene, report: measureSvgText(svg) });
      },
      (e: unknown) => live && setMeasured({ scene, error: String(e) }),
    );
    return () => {
      live = false;
    };
  }, [mode, scene]);

  async function run(pdf: (typeof LAB_PDFS)[number]): Promise<void> {
    setBusy(true);
    setPdfError(undefined);
    try {
      download(await pdf.make(fonts, base), pdf.file);
    } catch (e) {
      setPdfError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="lab">
      <style>{css}</style>
      <h1>{ui.labTitle}</h1>
      <div className="toolbar">
        <fieldset>
          <legend>{ui.textMode}</legend>
          {TEXT_MODES.map((m) => (
            <label key={m}>
              <input
                type="radio"
                name="mode"
                checked={mode === m}
                onChange={() => setMode(m)}
                data-testid={`mode-${m}`}
              />
              {ui.textModes[m]}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>{ui.base}</legend>
          {BASES.map((b) => (
            <label key={b}>
              <input type="radio" name="base" checked={base === b} onChange={() => setBase(b)} />
              {ui.mm(formatMm(b))}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>{ui.downloads}</legend>
          {LAB_PDFS.map((pdf) => (
            <button key={pdf.id} disabled={busy} onClick={() => void run(pdf)}>
              {ui.pdfs[pdf.id]}
            </button>
          ))}
          {busy && <span>{ui.pdfBusy}</span>}
          {pdfError && <span className="error" role="alert">{`${ui.pdfError}: ${pdfError}`}</span>}
        </fieldset>
      </div>
      <p className="hint">{ui.printHint}</p>
      <div className="sheet" ref={svgHost}>
        <SceneSvg
          scene={scene}
          fonts={fonts}
          textMode={mode}
          pxPerMm={PX_PER_MM}
          testId="lab-svg"
        />
      </div>
      {mode === 'font' && measured?.scene === scene && (
        <section className="measure">
          <h2>{ui.measureTitle}</h2>
          {measured.error && <p className="error">{`${ui.measureError}: ${measured.error}`}</p>}
          {measured.report && (
            <>
              <p data-testid="measure-summary">
                {ui.measureSummary(
                  measured.report.maxDeltaMm.toFixed(4),
                  measured.report.maxGlyphDeltaMm.toFixed(4),
                )}
              </p>
              <pre data-testid="measure-json">{JSON.stringify(measured.report, null, 1)}</pre>
            </>
          )}
        </section>
      )}
    </main>
  );
}
