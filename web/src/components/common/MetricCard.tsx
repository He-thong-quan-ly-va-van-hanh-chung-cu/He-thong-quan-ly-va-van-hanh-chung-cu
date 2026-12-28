import React from 'react';
import { StatCard, type StatCardColorScheme, type StatCardProps } from './StatCard';

export interface MetricCardProps extends Omit<StatCardProps, 'title' | 'colorScheme'> {
  title?: string;
  label?: string;
  colorScheme?: StatCardColorScheme;
  accent?: StatCardColorScheme;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  title,
  label,
  colorScheme,
  accent,
  ...rest
}) => (
  <StatCard
    title={title ?? label ?? ''}
    colorScheme={colorScheme ?? accent ?? 'indigo'}
    {...rest}
  />
);
