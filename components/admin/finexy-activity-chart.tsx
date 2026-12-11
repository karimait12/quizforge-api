'use client';

import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export function FinexyActivityChart({ data }: { data: Array<{ month: string; generated: number; completed: number; users: number }> }) {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');
  const visible = range === '7d' ? data.slice(-7) : range === '30d' ? data.slice(-30) : data;
  return (
    <div className="card p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Platform Activity</h3>
          <p className="text-xs text-muted-foreground">Generated, completed and new users</p>
        </div>
        <div className="flex gap-1 rounded-full bg-muted p-1">
          {(['7d', '30d', '90d'] as const).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                range === r ? 'bg-ink text-white' : 'text-muted-foreground'
              }`}
            >
              Last {r}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-5 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={visible} barGap={2}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
            <YAxis tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
            <Tooltip cursor={{ fill: 'rgba(242,106,33,0.06)' }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="generated" name="Generated" fill="#F26A21" radius={[6, 6, 0, 0]} />
            <Bar dataKey="completed" name="Completed" fill="#1C1F26" radius={[6, 6, 0, 0]} />
            <Bar dataKey="users" name="New users" fill="#FDE9DD" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}