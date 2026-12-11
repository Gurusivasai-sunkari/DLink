import React, { useRef } from 'react';
import { motion, useInView, useReducedMotion } from 'framer-motion';

export interface LineMaskItem {
  text: string;
  className?: string;
}

interface LineMaskSplitProps {
  lines: LineMaskItem[];
  reverse?: boolean;
  className?: string;
}

export const LineMaskSplit: React.FC<LineMaskSplitProps> = ({
  lines,
  reverse = true,
  className = '',
}) => {
  const containerRef = useRef<HTMLHeadingElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const isInView = useInView(containerRef, {
    once: !reverse,
    amount: 0.25,
  });

  const visible = prefersReducedMotion ? true : isInView;

  return (
    <h2 ref={containerRef} className={className}>
      {lines.map((line, index) => (
        <span key={line.text} className="block overflow-hidden">
          <motion.span
            initial={
              prefersReducedMotion
                ? false
                : { y: '100%', filter: 'blur(16px)', opacity: 0 }
            }
            animate={
              visible
                ? { y: '0%', filter: 'blur(0px)', opacity: 1 }
                : { y: '100%', filter: 'blur(16px)', opacity: 0 }
            }
            transition={
              prefersReducedMotion
                ? { duration: 0 }
                : {
                    duration: 0.72,
                    delay: index * 0.12,
                    ease: [0.22, 1, 0.36, 1],
                  }
            }
            className={`block will-change-transform ${line.className ?? ''}`}
          >
            {line.text}
          </motion.span>
        </span>
      ))}
    </h2>
  );
};
