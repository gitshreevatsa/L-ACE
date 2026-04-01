import { motion, type HTMLMotionProps } from 'framer-motion';
import { type ReactNode } from 'react';

interface GlassCardProps extends Omit<HTMLMotionProps<'div'>, 'children'> {
  children: ReactNode;
  glow?: 'green' | 'gold' | 'none';
  hoverable?: boolean;
}

export function GlassCard({
  children,
  glow = 'none',
  hoverable = false,
  className = '',
  ...props
}: GlassCardProps) {
  const glowStyle =
    glow === 'green'
      ? 'shadow-[0_0_24px_rgba(0,255,135,0.15)] border-[rgba(0,255,135,0.25)]'
      : glow === 'gold'
      ? 'shadow-[0_0_24px_rgba(255,215,0,0.15)] border-[rgba(255,215,0,0.25)]'
      : '';

  return (
    <motion.div
      className={`
        glass
        ${hoverable ? 'glass-hover cursor-pointer' : ''}
        ${glowStyle}
        ${className}
      `}
      {...props}
    >
      {children}
    </motion.div>
  );
}
