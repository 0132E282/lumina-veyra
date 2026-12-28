import { createContext, useRef, useState, type ReactNode, type RefObject } from 'react';

type Target = HTMLDivElement | null;
export const NoteEditor = createContext<RefObject<(() => void) | null> | null>(null);
export const QuickTarget = createContext<Target>(null);
export const RegisterQuick = createContext<((node: Target) => void) | undefined>(undefined);
export const ToolTarget = createContext<Target>(null);
export const RegisterTools = createContext<((node: Target) => void) | undefined>(undefined);

export function ConversationTools({ children }: { children: ReactNode }) {
  const editor = useRef<(() => void) | null>(null);
  const [target, register] = useState<Target>(null);
  const [quick, registerQuick] = useState<Target>(null);
  return (
    <RegisterQuick.Provider value={registerQuick}>
      <QuickTarget.Provider value={quick}>
        <RegisterTools.Provider value={register}>
          <ToolTarget.Provider value={target}>
            <NoteEditor.Provider value={editor}>{children}</NoteEditor.Provider>
          </ToolTarget.Provider>
        </RegisterTools.Provider>
      </QuickTarget.Provider>
    </RegisterQuick.Provider>
  );
}
