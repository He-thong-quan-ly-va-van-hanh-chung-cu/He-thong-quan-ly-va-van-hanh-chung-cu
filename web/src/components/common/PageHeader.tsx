import React from 'react';
import { FeatureHeader, type FeatureHeaderProps } from './FeatureHeader';
import { Breadcrumbs, type BreadcrumbItem } from './Breadcrumbs';

export interface PageHeaderProps extends FeatureHeaderProps {
  breadcrumbs?: BreadcrumbItem[];
}

export const PageHeader: React.FC<PageHeaderProps> = ({ breadcrumbs, ...props }) => (
  <div className="space-y-2">
    {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}
    <FeatureHeader {...props} />
  </div>
);
