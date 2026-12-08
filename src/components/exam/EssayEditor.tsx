"use client";

import { memo, useEffect, useMemo, useRef } from "react";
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
import { cn } from "@/lib/utils";

export type EditorActivityType =
  | "copy_detected"
  | "paste_detected"
  | "cut_detected"
  | "context_menu"
  | "drag_drop";

interface EssayEditorProps {
  questionId: string;
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  onActivity?: (
    type: EditorActivityType,
    details?: Record<string, unknown>
  ) => void;
}

export const EssayEditor = memo(function EssayEditor({
  questionId,
  value,
  onChange,
  disabled = false,
  onActivity,
}: EssayEditorProps) {
  const onChangeRef = useRef(onChange);
  const onActivityRef = useRef(onActivity);
  onChangeRef.current = onChange;
  onActivityRef.current = onActivity;

  const activeQuestionIdRef = useRef(questionId);
  const isSwitchingRef = useRef(false);
  const cursorMapRef = useRef<Record<string, { from: number; to: number }>>({});

  const extensions = useMemo(
    () => [
      StarterKit,
      Placeholder.configure({
        placeholder:
          "Tuliskan jawaban esai Anda di sini secara terstruktur dan jelas...",
      }),
    ],
    []
  );

  const editor = useEditor({
    extensions,
    content: value,
    editable: !disabled,
    immediatelyRender: false,
    onUpdate: ({ editor: ed }) => {
      if (isSwitchingRef.current) return;
      onChangeRef.current(ed.getHTML());
    },
    onSelectionUpdate: ({ editor: ed }) => {
      if (isSwitchingRef.current || !activeQuestionIdRef.current) return;
      cursorMapRef.current[activeQuestionIdRef.current] = {
        from: ed.state.selection.from,
        to: ed.state.selection.to,
      };
    },
  });

  useEffect(() => {
    if (!editor) return;

    if (activeQuestionIdRef.current !== questionId) {
      cursorMapRef.current[activeQuestionIdRef.current] = {
        from: editor.state.selection.from,
        to: editor.state.selection.to,
      };
      activeQuestionIdRef.current = questionId;
      isSwitchingRef.current = true;
      editor.commands.setContent(value || "", false);

      try {
        const saved = cursorMapRef.current[questionId];
        const maxPos = Math.max(1, editor.state.doc.content.size);
        if (saved) {
          const from = Math.max(1, Math.min(saved.from, maxPos));
          const to = Math.max(1, Math.min(saved.to, maxPos));
          editor.commands.setTextSelection({ from, to });
        } else if (editor.state.doc.textContent.length > 0) {
          const endPos = Math.max(1, editor.state.doc.content.size - 1);
          editor.commands.setTextSelection(endPos);
        }
      } catch {
        // Abaikan jika posisi kursor di luar rentang dokumen baru
      }

      isSwitchingRef.current = false;
      return;
    }

    const currentHtml = editor.getHTML();
    const normalizedIncoming = value || "<p></p>";
    if (currentHtml !== value && currentHtml !== normalizedIncoming) {
      isSwitchingRef.current = true;
      editor.commands.setContent(value || "", false);
      isSwitchingRef.current = false;
    }
  }, [editor, questionId, value]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  if (!editor) {
    return (
      <div className="min-h-[340px] rounded-2xl border border-slate-200 bg-white p-5 text-sm text-[#52607A]">
        Memuat editor jawaban...
      </div>
    );
  }

  const toolbarButtons = [
    {
      label: "Tebal (Bold)",
      icon: <Bold className="h-4 w-4" />,
      active: editor.isActive("bold"),
      onClick: () => editor.chain().focus().toggleBold().run(),
    },
    {
      label: "Miring (Italic)",
      icon: <Italic className="h-4 w-4" />,
      active: editor.isActive("italic"),
      onClick: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: "Paragraf",
      icon: <Pilcrow className="h-4 w-4" />,
      active: editor.isActive("paragraph"),
      onClick: () => editor.chain().focus().setParagraph().run(),
    },
    {
      label: "Daftar Poin",
      icon: <List className="h-4 w-4" />,
      active: editor.isActive("bulletList"),
      onClick: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: "Daftar Bernomor",
      icon: <ListOrdered className="h-4 w-4" />,
      active: editor.isActive("orderedList"),
      onClick: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      label: "Urungkan (Undo)",
      icon: <Undo2 className="h-4 w-4" />,
      active: false,
      onClick: () => editor.chain().focus().undo().run(),
    },
    {
      label: "Ulangi (Redo)",
      icon: <Redo2 className="h-4 w-4" />,
      active: false,
      onClick: () => editor.chain().focus().redo().run(),
    },
  ];

  return (
    <div
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
      onCopy={() =>
        onActivityRef.current?.("copy_detected", { source: "editor_copy" })
      }
      onPaste={() =>
        onActivityRef.current?.("paste_detected", { source: "editor_paste" })
      }
      onCut={() =>
        onActivityRef.current?.("cut_detected", { source: "editor_cut" })
      }
      onContextMenu={() =>
        onActivityRef.current?.("context_menu", { source: "editor_right_click" })
      }
      onDrop={() =>
        onActivityRef.current?.("drag_drop", { source: "editor_drop" })
      }
    >
      <div
        role="toolbar"
        aria-label="Alat format jawaban"
        className="flex flex-wrap items-center gap-1 border-b border-slate-100 bg-[#F8FAFE] px-3 py-2"
      >
        {toolbarButtons.map((btn) => (
          <button
            key={btn.label}
            type="button"
            disabled={disabled}
            onClick={btn.onClick}
            title={btn.label}
            aria-label={btn.label}
            className={cn(
              "flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors disabled:opacity-40",
              btn.active
                ? "bg-[#6675F7] text-white"
                : "text-[#52607A] hover:bg-[#EEF0FF] hover:text-[#1E293B]"
            )}
          >
            {btn.icon}
          </button>
        ))}
      </div>

      <div className="tiptap-editor px-5 py-4">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
});
