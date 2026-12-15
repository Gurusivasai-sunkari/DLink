import { useEffect, useState } from 'react';

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

function isEditableElement(el: Element | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') {
    return !(el as HTMLTextAreaElement).readOnly && !(el as HTMLTextAreaElement).disabled;
  }
  if (tag === 'INPUT') {
    const input = el as HTMLInputElement;
    if (input.readOnly || input.disabled) return false;
    return !NON_TEXT_INPUT_TYPES.has((input.type || 'text').toLowerCase());
  }
  return false;
}

function isTouchCapableDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches)
  );
}

/**
 * Detects whether the mobile virtual keyboard is currently open.
 * Uses visualViewport height shrinkage (>130px) and focused editable element
 * state on touch devices, without interfering with desktop input behavior.
 */
export function useKeyboardOpen(): boolean {
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    let rafId: number | null = null;
    const baseHeight = { value: window.innerHeight };

    const evaluate = () => {
      const vv = window.visualViewport;
      const layoutHeight = Math.max(window.innerHeight, baseHeight.value);
      const viewportShrunk = vv ? layoutHeight - vv.height > 130 : false;
      const focusedEditable = isEditableElement(document.activeElement);
      const touchDevice = isTouchCapableDevice();

      // Update baseline height only when not shrunk and no editable input is focused
      if (!viewportShrunk && !focusedEditable && window.innerHeight > baseHeight.value) {
        baseHeight.value = window.innerHeight;
      }

      const nextOpen = viewportShrunk || (touchDevice && focusedEditable);
      setIsKeyboardOpen((prev) => (prev === nextOpen ? prev : nextOpen));
    };

    const scheduleEvaluate = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        evaluate();
      });
    };

    const handleFocusIn = () => {
      evaluate();
    };

    const handleFocusOut = () => {
      // Wait a frame so focus transitions between two inputs don't flicker false
      scheduleEvaluate();
    };

    const vv = window.visualViewport;
    vv?.addEventListener('resize', scheduleEvaluate);
    vv?.addEventListener('scroll', scheduleEvaluate);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('focusout', handleFocusOut, true);
    window.addEventListener('resize', scheduleEvaluate);

    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      vv?.removeEventListener('resize', scheduleEvaluate);
      vv?.removeEventListener('scroll', scheduleEvaluate);
      document.removeEventListener('focusin', handleFocusIn, true);
      document.removeEventListener('focusout', handleFocusOut, true);
      window.removeEventListener('resize', scheduleEvaluate);
    };
  }, []);

  return isKeyboardOpen;
}
