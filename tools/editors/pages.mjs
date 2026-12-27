// Five editors that sites use, each in the same shape: `editors.NAME(place)` starts one in `place` and
// gives a function that says what it holds, in its own words.
import React from "react";
import { createRoot } from "react-dom/client";
import * as Draft from "draft-js";
import { createEditor as createLexical, $getRoot, FORMAT_TEXT_COMMAND } from "lexical";
import { registerRichText } from "@lexical/rich-text";
import { registerHistory, createEmptyHistoryState } from "@lexical/history";
import { EditorState as ProseState } from "prosemirror-state";
import { EditorView as ProseView } from "prosemirror-view";
import { Schema } from "prosemirror-model";
import { schema as basic } from "prosemirror-schema-basic";
import { addListNodes } from "prosemirror-schema-list";
import { exampleSetup } from "prosemirror-example-setup";
import { createEditor as createSlate, Editor as SlateEditor } from "slate";
import { Slate, Editable, withReact } from "slate-react";
import { withHistory } from "slate-history";
import Quill from "quill";
const h = React.createElement;

window.editors = {
  draft(place) {
    let now;
    function Page() {
      const [state, set] = React.useState(() => Draft.EditorState.createEmpty()); now = state;
      return h(Draft.Editor, { editorState: state, onChange: set, handleKeyCommand: (c, s) => { const next = Draft.RichUtils.handleKeyCommand(s, c); if (next) set(next); return next ? "handled" : "not-handled"; } });
    }
    createRoot(place).render(h(Page));
    return () => Draft.convertToRaw(now.getCurrentContent()).blocks.map((b) => [b.type, b.text, b.inlineStyleRanges.map((r) => [r.offset, r.length, r.style])]);
  },
  lexical(place) {
    place.contentEditable = "true"; const e = createLexical({ onError(x) { throw x; } }); e.setRootElement(place); registerRichText(e); registerHistory(e, createEmptyHistoryState(), 300);
    return () => e.getEditorState().read(() => $getRoot().getChildren().map((p) => [p.getType(), p.getTextContent(), (p.getChildren?.() ?? []).map((t) => [t.getType(), t.getTextContent(), t.getFormat?.() ?? 0])]));
  },
  prosemirror(place) {
    const schema = new Schema({ nodes: addListNodes(basic.spec.nodes, "paragraph block*", "block"), marks: basic.spec.marks }), view = new ProseView(place, { state: ProseState.create({ schema, plugins: exampleSetup({ schema, menuBar: false }) }) });
    return () => view.state.doc.toJSON().content;
  },
  slate(place) {
    const e = withHistory(withReact(createSlate())), leaf = ({ attributes, children, leaf }) => h(leaf.bold ? "b" : "span", attributes, children);
    createRoot(place).render(h(Slate, { editor: e, initialValue: [{ type: "p", children: [{ text: "" }] }] }, h(Editable, { renderLeaf: leaf, onKeyDown(x) { if (x.ctrlKey && x.key === "b") { x.preventDefault(); SlateEditor.addMark(e, "bold", true); } } })));
    return () => e.children;
  },
  quill(place) { const q = new Quill(place, { theme: "snow" }); return () => q.getContents().ops; },
};
