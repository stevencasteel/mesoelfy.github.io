import { useEffect, useId, useRef } from 'react';
import { useStore } from '@/engine/state/global/useStore';
import { AudioSystem } from '@/engine/audio/AudioSystem';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { clsx } from 'clsx';

interface ModalContainerProps {
  children: React.ReactNode;
  title: string;
  type: string;
  widthClass?: string;
}

export const ModalContainer = ({ children, title, type, widthClass = "max-w-5xl" }: ModalContainerProps) => {
  const activeModal = useStore((s) => s.activeModal);
  const closeModal = useStore((s) => s.closeModal);
  const isOpen = activeModal === type;
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
        AudioSystem.playSound('ui_menu_close');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen, closeModal]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-modal flex items-center justify-center p-4 md:p-10 pointer-events-none">
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            initial={{ scale: 0.9, opacity: 0, y: 20 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 10 }}
            transition={{ type: "spring", bounce: 0, duration: 0.3 }}
            className={clsx(
              "relative w-full h-full max-h-[90vh] bg-black border border-primary-green/50 shadow-[0_0_50px_rgba(0,255,65,0.1)] flex flex-col overflow-hidden pointer-events-auto focus:outline-none",
              widthClass
            )}
          >
            {/* HEADER */}
            <div className="flex items-center justify-between px-4 py-3 bg-primary-green/10 border-b border-primary-green/30 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-3 h-3 bg-critical-red rounded-full animate-pulse shrink-0" />
                <h2
                  id={titleId}
                  className="font-header font-black text-primary-green text-base md:text-xl tracking-widest uppercase truncate"
                >
                  {title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => { closeModal(); AudioSystem.playSound('ui_menu_close'); }}
                onMouseEnter={() => AudioSystem.playHover()}
                className="p-1 hover:bg-critical-red hover:text-black text-primary-green transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-green"
              >
                <X />
              </button>
            </div>

            {/* CONTENT */}
            <div className="flex-1 overflow-hidden relative">
              <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(rgba(18,16,16,0)_50%,rgba(0,0,0,0.1)_50%)] bg-[length:100%_4px] opacity-20 z-0" />
              <div className="relative z-10 w-full h-full">
                {children}
              </div>
            </div>

            {/* FOOTER */}
            <div className="px-4 py-1 bg-black border-t border-primary-green/30 text-xs text-primary-green-dim font-mono text-right shrink-0">
              MODE: SECURE // ENCRYPTION: ENABLED
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
