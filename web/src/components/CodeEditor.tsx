import { useEffect, useRef } from 'react';
import { EditorState, Compartment, type Extension } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { python } from '@codemirror/lang-python';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { tags as t } from '@lezer/highlight';

/** Restrained highlight palette tuned for the warm light surface (all ≥ 4.5:1). */
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword], color: 'var(--syn-kw)', fontWeight: '500' },
  { tag: [t.string, t.special(t.string), t.character], color: 'var(--syn-str)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--syn-num)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--syn-fn)' },
  { tag: [t.typeName, t.className, t.standard(t.typeName)], color: 'var(--syn-type)' },
  { tag: [t.processingInstruction, t.meta], color: 'var(--syn-meta)' },
  { tag: t.invalid, color: 'var(--err)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '14px', backgroundColor: 'var(--editor-bg)', color: 'var(--ink)' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.6' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--accent)' },
  '.cm-gutters': { backgroundColor: 'var(--editor-bg)', color: 'var(--ink-4)', border: 'none', paddingRight: '6px' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '34px', paddingLeft: '8px' },
  '.cm-activeLine': { backgroundColor: 'var(--editor-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--editor-line)', color: 'var(--ink-2)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': { backgroundColor: 'var(--editor-sel) !important' },
  '.cm-matchingBracket': { backgroundColor: 'var(--accent-soft)', outline: '1px solid var(--line-strong)' },
  '.cm-tooltip': { border: '1px solid var(--line-strong)', backgroundColor: 'var(--raised)', borderRadius: '8px', boxShadow: 'var(--shadow-pop)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--selected)', color: 'var(--ink)' },
  '&.cm-readonly .cm-content': { caretColor: 'transparent' },
});

function langExt(lang: string): Extension {
  if (lang === 'python') return python();
  if (lang === 'java') return java();
  return cpp(); // C and C++
}

export interface CodeEditorProps {
  value: string;
  language: string;
  onChange?: (v: string) => void;
  readOnly?: boolean;
  highlighting?: boolean;
  autocomplete?: boolean;
  allowPaste?: boolean;
  label: string;
  /** Keyboard shortcuts handled by the editor (Mod-Enter etc.). */
  shortcuts?: { key: string; run: () => void }[];
}

export default function CodeEditor({ value, language, onChange, readOnly, highlighting = true, autocomplete = false, allowPaste = true, label, shortcuts = [] }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const comp = useRef({ lang: new Compartment(), hl: new Compartment(), ac: new Compartment(), ro: new Compartment(), paste: new Compartment(), keys: new Compartment() });
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const shortcutRef = useRef(shortcuts);
  shortcutRef.current = shortcuts;

  useEffect(() => {
    const c = comp.current;
    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        indentUnit.of('    '),
        EditorState.tabSize.of(4),
        c.keys.of([]),
        keymap.of([indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap]),
        c.lang.of(langExt(language)),
        c.hl.of(highlighting ? syntaxHighlighting(highlight) : []),
        c.ac.of(autocompletion({ activateOnTyping: autocomplete, override: autocomplete ? undefined : [] })),
        c.ro.of([EditorState.readOnly.of(!!readOnly), EditorView.editable.of(!readOnly)]),
        c.paste.of(allowPaste ? [] : EditorView.domEventHandlers({ paste: () => true, drop: () => true })),
        theme,
        EditorView.contentAttributes.of({ 'aria-label': label }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChangeRef.current?.(u.state.doc.toString());
        }),
      ],
    });
    view.current = new EditorView({ state, parent: host.current! });
    return () => view.current?.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // External value changes (problem switch, reset, remote relay update).
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const c = comp.current;
    v.dispatch({
      effects: [
        c.lang.reconfigure(langExt(language)),
        c.hl.reconfigure(highlighting ? syntaxHighlighting(highlight) : []),
        c.ac.reconfigure(autocompletion({ activateOnTyping: autocomplete, override: autocomplete ? undefined : [] })),
        c.ro.reconfigure([EditorState.readOnly.of(!!readOnly), EditorView.editable.of(!readOnly)]),
        c.paste.reconfigure(allowPaste ? [] : EditorView.domEventHandlers({ paste: () => true, drop: () => true })),
        c.keys.reconfigure(keymap.of(shortcutRef.current.map((s) => ({ key: s.key, preventDefault: true, run: () => (shortcutRef.current.find((x) => x.key === s.key)?.run(), true) })))),
      ],
    });
  }, [language, highlighting, autocomplete, readOnly, allowPaste, shortcuts.map((s) => s.key).join()]);

  return <div ref={host} style={{ height: '100%', overflow: 'hidden' }} />;
}
