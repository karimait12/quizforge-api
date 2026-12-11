'use client';

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';

export function NotificationAnalyticsChart({ data }: { data: Array<{ date: string; sent: number; failed: number; read: number }> }) {
  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={data}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="date" tick={{ fontSize: 12 }} />
        <YAxis tick={{ fontSize: 12 }} />
        <Tooltip />
        <Legend />
        <Bar dataKey="sent" fill="#4f46e5" />
        <Bar dataKey="failed" fill="#ef4444" />
        <Bar dataKey="read" fill="#22c55e" />
      </BarChart>
    </ResponsiveContainer>
  );
}