import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
}

export const Card: React.FC<CardProps> = ({ children, className = '', ...props }) => {
  return (
    <div
      className={`bg-white rounded-2xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden transition-all ${className}`}
      {...props}
    >
      {children}
    </div>
  );
};

export const CardHeader: React.FC<CardProps> = ({ children, className = '', ...props }) => {
  const hasFlexRow = /\bflex-row\b/.test(className);
  const baseLayout = hasFlexRow ? 'flex' : 'flex flex-col space-y-1';
  const hasPadding = /(?:^|\s)p-\S/.test(className);
  const basePadding = hasPadding ? '' : 'px-5 py-4 md:px-6 md:py-5';
  return (
    <div className={`${basePadding} border-b border-slate-100 ${baseLayout} ${className}`} {...props}>
      {children}
    </div>
  );
};

export const CardTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({
  children,
  className = '',
  ...props
}) => {
  const hasTextSize = /\b(?:sm:|md:|lg:|xl:)?text-(?:xs|sm|base|lg|xl|[2-9]xl)\b/.test(className);
  const hasTextColor = /\btext-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)(?:-\d{2,3})?\b/.test(className);
  const baseSize = hasTextSize ? '' : 'text-base';
  const baseColor = hasTextColor ? '' : 'text-slate-900';
  return (
    <h3 className={`${baseSize} font-semibold ${baseColor} tracking-tight ${className}`} {...props}>
      {children}
    </h3>
  );
};

export const CardDescription: React.FC<React.HTMLAttributes<HTMLParagraphElement>> = ({
  children,
  className = '',
  ...props
}) => {
  return (
    <p className={`text-xs md:text-[13px] text-slate-500 font-normal leading-relaxed ${className}`} {...props}>
      {children}
    </p>
  );
};

export const CardContent: React.FC<CardProps> = ({ children, className = '', ...props }) => {
  const hasPadding = /(?:^|\s)p-\S/.test(className);
  const basePadding = hasPadding ? '' : 'p-5 md:p-6';
  return (
    <div className={`${basePadding} ${className}`} {...props}>
      {children}
    </div>
  );
};

export const CardFooter: React.FC<CardProps> = ({ children, className = '', ...props }) => {
  return (
    <div className={`px-5 py-3.5 md:px-6 bg-slate-50/80 border-t border-slate-100 flex items-center justify-end gap-2.5 ${className}`} {...props}>
      {children}
    </div>
  );
};
