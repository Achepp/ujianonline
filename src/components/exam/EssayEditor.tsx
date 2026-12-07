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
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
  onActivity?: (
    type: EditorActivityType,
    details?: Record<string, unknown>
  ) => void;
}

export const EssayEditor = memo(function EssayEditor({
  value,
  onChange,
  disabled = false,
  onActivity,
}: EssayEditorProps) {
  const onChangeRef = useRef(onChange);
  const onActivityRef = useRef(onActivity);
  onChangeRef.current = onChange;
  onActivityRef.current = onActivity;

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
      onChangeRef.current(ed.getHTML());
    },
  });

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
