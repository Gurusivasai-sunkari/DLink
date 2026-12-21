import { motion, useIsPresent, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';

export function PostRemovalItem({ id, settling, children, className }: {
  id: string;
  settling: boolean;
  children: ReactNode;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const present = useIsPresent();
  return (
    <motion.div
      className={className}
      inert={!present || undefined}
      initial={false}
      animate={{ opacity: 1, scale: 1 }}
      layout={!reduced && settling ? 'position' : false}
      transition={{ layout: { duration: 0.2, ease: 'easeOut' } }}
      variants={{
        removed: (removing: ReadonlySet<string>) => !reduced && removing?.has(id)
          ? { opacity: 0, scale: 0.985, pointerEvents: 'none', transition: { duration: 0.16, ease: 'easeOut' } }
          : { opacity: 0, transition: { duration: 0 } },
      }}
      exit="removed"
    >
      {children}
    </motion.div>
  );
}
