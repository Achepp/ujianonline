"use client";

import React, { useEffect } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Bold,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
  Redo2,
  Undo2,
} from "lucide-react";

interface EssayEditorProps {
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  onActivity?: (
    type:
      | "copy_detected"
      | "paste_detected"
      | "cut_detected"
      | "context_menu"
      | "drag_drop",
    details?: Record<string, unknown>
  ) => void;
}

export function EssayEditor({
  value,
  onChange,
  disabled = false,
  onActivity,
}: EssayEditorProps) {
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit,
      Placeholder.configure({
        placeholder:
          "Tulis jawaban esai Anda secara jelas dan terstruktur di sini...",
      }),
    ],
    content: value,
    editable: !disabled,
    onUpdate({ editor: ed }) {
      onChange(ed.getHTML());
    },
  });

  // Sync editor content when switching questions
  useEffect(() => {
    if (!editor) return;
    if (editor.getHTML() !== value) {
      editor.commands.setContent(value || "", false);
    }
  }, [editor, value]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  if (!editor) {
    return (
      <div className="min-h-[340px] rounded-2xl border border-[#DCE2F0] bg-white p-4 text-sm text-[#52607A]">
        Menyiapkan editor jawaban...
      </div>
    );
  }

  const toolBtn = (active: boolean) =>
    `inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors ${
      active
        ? "bg-[#6675F7] text-white"
        : "text-[#475569] hover:bg-[#EEF0FF] hover:text-[#1E293B]"
    }`;

  return (
    <div
      className="overflow-hidden rounded-2xl border border-[#DCE2F0] bg-white"
      onCopy={() => onActivity?.("copy_detected", { source: "editor_copy" })}
      onPaste={() => onActivity?.("paste_detected", { source: "editor_paste" })}
      onCut={() => onActivity?.("cut_detected", { source: "editor_cut" })}
      onContextMenu={() =>
        onActivity?.("context_menu", { source: "editor_right_click" })
      }
      onDrop={() => onActivity?.("drag_drop", { source: "editor_drop" })}
    >
      {/* Toolbar */}
      <div
        role="toolbar"
        aria-label="Alat format teks esai"
        className="flex flex-wrap items-center gap-1 border-b border-[#EDF0F7] bg-[#F8FAFE] px-3 py-2"
      >
        <button
          type="button"
          aria-label="Tebal"
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleBold().run()}
          className={toolBtn(editor.isActive("bold"))}
        >
          <Bold className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Miring"
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleItalic().run()}
          className={toolBtn(editor.isActive("italic"))}
        >
          <Italic className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Paragraf"
          disabled={disabled}
          onClick={() => editor.chain().focus().setParagraph().run()}
          className={toolBtn(editor.isActive("paragraph"))}
        >
          <Pilcrow className="h-4 w-4" />
        </button>
        <span className="mx-1 h-5 w-px bg-[#DCE2F0]" aria-hidden="true" />
        <button
          type="button"
          aria-label="Daftar poin"
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleBulletList().run()}
          className={toolBtn(editor.isActive("bulletList"))}
        >
          <List className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Daftar bernomor"
          disabled={disabled}
          onClick={() => editor.chain().focus().toggleOrderedList().run()}
          className={toolBtn(editor.isActive("orderedList"))}
        >
          <ListOrdered className="h-4 w-4" />
        </button>
        <span className="mx-1 h-5 w-px bg-[#DCE2F0]" aria-hidden="true" />
        <button
          type="button"
          aria-label="Undo"
          disabled={disabled || !editor.can().undo()}
          onClick={() => editor.chain().focus().undo().run()}
          className={`${toolBtn(false)} disabled:opacity-40`}
        >
          <Undo2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Redo"
          disabled={disabled || !editor.can().redo()}
          onClick={() => editor.chain().focus().redo().run()}
          className={`${toolBtn(false)} disabled:opacity-40`}
        >
          <Redo2 className="h-4 w-4" />
        </button>
      </div>

      {/* Editor Surface */}
      <div className="tiptap-editor p-5">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
