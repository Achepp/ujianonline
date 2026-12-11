"use client";

import { useMemo } from "react";
import { parseQuestionContent } from "@/lib/question-format";
import { cn } from "@/lib/utils";

export interface FormattedQuestionTextProps {
  text: string;
  variant?: "default" | "compact";
  protectedContent?: boolean;
  className?: string;
}

export function FormattedQuestionText({
  text,
  variant = "default",
  protectedContent = false,
  className,
}: FormattedQuestionTextProps) {
  const parsed = useMemo(() => parseQuestionContent(text), [text]);
  const isCompact = variant === "compact";
  const hasContextBlock = parsed.contextParagraphs.length > 0;
  const hasItems = parsed.items.length > 0;
  const hasHeaderOrContext = Boolean(parsed.title) || hasContextBlock;

  return (
    <div
      draggable={protectedContent ? false : undefined}
      className={cn(
        "min-w-0",
        protectedContent && "select-none",
        className
      )}
    >
      {parsed.title && (
        <h2
          className={cn(
            "font-bold tracking-tight text-[#1E293B] break-words",
            isCompact
              ? "text-sm sm:text-base"
              : "text-lg sm:text-xl"
          )}
        >
          {parsed.title}
        </h2>
      )}

      {hasContextBlock && (
        <div
          className={cn(
            parsed.title ? (isCompact ? "mt-2" : "mt-3") : "",
            hasItems
              ? isCompact
                ? "space-y-1.5 rounded-xl border border-[#E6EBF5] bg-[#F8FAFE] px-3.5 py-2.5"
                : "space-y-2.5 rounded-xl border border-[#E6EBF5] bg-[#F8FAFE] px-4 py-3.5 sm:px-5 sm:py-4"
              : isCompact
                ? "space-y-2"
                : "space-y-3"
          )}
        >
          {parsed.contextParagraphs.map((paragraph, index) => (
            <p
              key={index}
              className={cn(
                "break-words",
                hasItems
                  ? isCompact
                    ? "text-xs leading-relaxed font-normal text-[#334155] sm:text-sm"
                    : "text-[15px] leading-[1.75] font-normal text-[#334155] sm:text-base"
                  : isCompact
                    ? "text-sm leading-relaxed font-medium text-[#1E293B]"
                    : "text-[15px] leading-[1.75] font-medium text-[#1E293B] sm:text-base"
              )}
            >
              {paragraph}
            </p>
          ))}
        </div>
      )}

      {hasItems && (
        <div
          className={
            hasHeaderOrContext ? (isCompact ? "mt-3.5" : "mt-5") : undefined
          }
        >
          {parsed.questionsHeading && (
            <p
              className={cn(
                "font-bold text-[#1E293B]",
                isCompact
                  ? "mb-2 text-xs sm:text-sm"
                  : "mb-3 text-sm sm:text-[15px]"
              )}
            >
              {parsed.questionsHeading}
            </p>
          )}

          <ol className={isCompact ? "space-y-2" : "space-y-3"}>
            {parsed.items.map((item) => (
              <li
                key={item.number}
                className={cn(
                  "rounded-xl border border-slate-200/75 bg-white",
                  isCompact
                    ? "px-3.5 py-2.5"
                    : "px-4 py-3 sm:px-4.5 sm:py-3.5"
                )}
              >
                <div
                  className={cn(
                    "flex items-start",
                    isCompact ? "gap-2" : "gap-2.5 sm:gap-3"
                  )}
                >
                  <span
                    className={cn(
                      "shrink-0 pt-0.5 text-right font-bold tabular-nums text-[#4352D8]",
                      isCompact
                        ? "w-6 text-sm"
                        : "w-7 text-[15px] sm:text-base"
                    )}
                  >
                    {item.number}.
                  </span>

                  <div className="min-w-0 flex-1">
                    {item.text && (
                      <p
                        className={cn(
                          "font-medium text-[#1E293B] break-words",
                          isCompact
                            ? "text-sm leading-relaxed"
                            : "text-[15px] leading-[1.65] sm:text-base"
                        )}
                      >
                        {item.text}
                      </p>
                    )}

                    {item.subItems.length > 0 && (
                      <ol
                        className={cn(
                          item.text ? (isCompact ? "mt-2" : "mt-2.5") : "",
                          isCompact ? "space-y-1.5 pl-0.5" : "space-y-2 pl-1"
                        )}
                      >
                        {item.subItems.map((sub) => (
                          <li
                            key={sub.marker}
                            className={cn(
                              "flex items-baseline",
                              isCompact ? "gap-2" : "gap-2.5"
                            )}
                          >
                            <span
                              className={cn(
                                "shrink-0 font-semibold tabular-nums text-[#52607A]",
                                isCompact
                                  ? "min-w-[1.65rem] text-xs"
                                  : "min-w-[1.85rem] text-sm"
                              )}
                            >
                              {sub.marker}
                            </span>
                            <span
                              className={cn(
                                "min-w-0 flex-1 font-normal text-[#334155] break-words",
                                isCompact
                                  ? "text-xs leading-relaxed sm:text-sm"
                                  : "text-sm leading-[1.65] sm:text-[15px]"
                              )}
                            >
                              {sub.text}
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {parsed.closingParagraphs.length > 0 && (
        <div
          className={cn(
            "text-[#52607A] break-words",
            isCompact
              ? "mt-2.5 space-y-1.5 text-xs leading-relaxed"
              : "mt-4 space-y-2 text-sm leading-relaxed"
          )}
        >
          {parsed.closingParagraphs.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
      )}
    </div>
  );
}
