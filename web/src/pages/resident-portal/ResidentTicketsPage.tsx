import React, { useState } from 'react';
import { FeatureHeader } from '../../components/common';
import { CreateTicketTab } from './tickets/CreateTicketTab';
import { TicketTimelineTab } from './tickets/TicketTimelineTab';
import { TicketRatingTab } from './tickets/TicketRatingTab';

type TicketTabKey = 'create' | 'timeline' | 'rating';

export const ResidentTicketsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TicketTabKey>('create');

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <FeatureHeader
        accent="orange"
        eyebrow="Hỗ trợ kỹ thuật"
        title="Hỗ trợ sửa chữa & sự cố"
        description="Gửi yêu cầu báo hỏng, nghiệm thu đánh giá và xem lịch sử sự cố"
      />

      <div
        className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80"
        role="tablist"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'create'}
          onClick={() => setActiveTab('create')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition min-h-[40px] ${
            activeTab === 'create'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Báo sự cố mới
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'rating'}
          onClick={() => setActiveTab('rating')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition min-h-[40px] ${
            activeTab === 'rating'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Nghiệm thu & đánh giá
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'timeline'}
          onClick={() => setActiveTab('timeline')}
          className={`px-4 py-2 rounded-lg text-sm font-semibold transition min-h-[40px] ${
            activeTab === 'timeline'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Lịch sử
        </button>
      </div>

      {activeTab === 'create' && (
        <CreateTicketTab onGoToTimeline={() => setActiveTab('timeline')} />
      )}
      {activeTab === 'rating' && <TicketRatingTab />}
      {activeTab === 'timeline' && <TicketTimelineTab />}
    </div>
  );
};

export default ResidentTicketsPage;
