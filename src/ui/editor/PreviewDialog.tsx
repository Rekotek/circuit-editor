import { useMemo, useState, type ReactElement } from 'react';
import type { Doc } from '../../model/document.ts';
import { SceneSvg } from '../../render-svg/index.ts';
import {
  controlSheetScene,
  documentScene,
  twoUpPreviewScene,
  type FontSet,
} from '../../scene/index.ts';
import { useModal } from '../focus.ts';
import { ui } from '../strings.ts';
import type { ExportMode } from './export.ts';

/** Exactly what goes to the PDF: the same scene, without grid, margins and highlights (SPEC §4). */
export function PreviewDialog({
  doc,
  fonts,
  student,
  onStudent,
  cutMark,
  onCutMark,
  onDownload,
  busy,
  error,
  onClose,
}: {
  doc: Doc;
  fonts: FontSet;
  student: boolean;
  onStudent: (v: boolean) => void;
  cutMark: boolean;
  onCutMark: (v: boolean) => void;
  /** The sheet on screen as a PDF, with the same questions as from the menu. */
  onDownload: (mode: ExportMode) => void;
  busy: boolean;
  error: string | undefined;
  onClose: () => void;
}): ReactElement {
  const backdrop = useModal();
  const twoUpAllowed = doc.page.format === 'A5';
  const [mode, setMode] = useState<ExportMode>('single');
  const scene = useMemo(() => {
    if (mode === 'control') return controlSheetScene(fonts);
    const card = documentScene(doc, fonts, { student });
    return mode === 'two-up' && twoUpAllowed ? twoUpPreviewScene(card, cutMark) : card;
  }, [doc, fonts, mode, twoUpAllowed, student, cutMark]);
  const pxPerMm = Math.min(
    (window.innerWidth * 0.8) / (scene.width / 100),
    (window.innerHeight * 0.75) / (scene.height / 100),
  );
  return (
    <div ref={backdrop} className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog"
        role="dialog"
        aria-label={ui.editor.previewTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <strong>{ui.editor.previewTitle}</strong>
          <label>
            <input type="radio" checked={mode === 'single'} onChange={() => setMode('single')} />
            {ui.editor.previewSingle}
          </label>
          <label title={twoUpAllowed ? undefined : ui.editor.twoUpOnlyA5}>
            <input
              type="radio"
              checked={mode === 'two-up'}
              disabled={!twoUpAllowed}
              onChange={() => setMode('two-up')}
              data-testid="preview-two-up"
            />
            {ui.editor.previewTwoUp}
          </label>
          <label>
            <input
              type="radio"
              checked={mode === 'control'}
              onChange={() => setMode('control')}
              data-testid="preview-control"
            />
            {ui.editor.previewControl}
          </label>
          <label title={ui.editor.studentHint}>
            <input
              type="checkbox"
              checked={student}
              disabled={mode === 'control'}
              onChange={(e) => onStudent(e.target.checked)}
              data-testid="preview-student"
            />
            {ui.editor.student}
          </label>
          <label title={ui.editor.cutMarkHint}>
            <input
              type="checkbox"
              checked={cutMark}
              disabled={mode !== 'two-up'}
              onChange={(e) => onCutMark(e.target.checked)}
              data-testid="preview-cut-mark"
            />
            {ui.editor.cutMark}
          </label>
          <button
            className="btn btn-primary"
            onClick={() => onDownload(mode)}
            disabled={busy}
            data-testid="preview-download"
          >
            {busy ? ui.editor.pdfBusy : ui.editor.download}
          </button>
          <button onClick={onClose} autoFocus data-testid="preview-close">
            {ui.editor.close}
          </button>
        </header>
        {error && (
          <p className="error" role="alert">
            {`${ui.editor.pdfError}: ${error}`}
          </p>
        )}
        <div className="sheet">
          <SceneSvg
            scene={scene}
            fonts={fonts}
            textMode="outline"
            pxPerMm={pxPerMm}
            testId="preview-svg"
          />
        </div>
      </div>
    </div>
  );
}
