// ============================================================================
// AdServe Pro - Analytics Page
// Advanced reporting and data visualization
// ============================================================================

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, ResponsiveContainer, Legend, PieChart, Pie, Cell,
} from 'recharts';
import { motion } from 'framer-motion';
import {
  Calendar, Download, Filter, TrendingUp, TrendingDown, Minus,
  ChevronDown, RefreshCw, Table, BarChart3, PieChart as PieChartIcon,
} from 'lucide-react';
import { api } from '../api/client';
import { formatCurrency, formatNumber, formatPercent } from '../utils/formatters';

const Analytics: React.FC = () => {
  const [dateRange, setDateRange] = useState({ start: '2024-01-01', end: '2024-01-31' });
  const [granularity, setGranularity] = useState<'hour' | 'day' | 'week' | 'month'>('day');
  const [metric, setMetric] = useState('impressions');
  const [viewType, setViewType] = useState<'chart' | 'table'>('chart');

  // Fetch analytics data
  const { data: analyticsData, isLoading } = useQuery({
    queryKey: ['analytics', dateRange, granularity, metric],
    queryFn: () => api.get('/analytics/timeseries', {
      params: {
        startDate: dateRange.start,
        endDate: dateRange.end,
        granularity,
        metric,
      },
    }),
  });

  // Mock data for demo
  const chartData = analyticsData?.data || [
    { date: '2024-01-01', impressions: 125000, clicks: 3200, conversions: 145, spend: 4500, revenue: 12000, ctr: 2.56, cvr: 4.53 },
    { date: '2024-01-02', impressions: 138000, clicks: 3800, conversions: 168, spend: 5200, revenue: 14500, ctr: 2.75, cvr: 4.42 },
    { date: '2024-01-03', impressions: 142000, clicks: 4100, conversions: 182, spend: 5800, revenue: 16200, ctr: 2.89, cvr: 4.44 },
    { date: '2024-01-04', impressions: 135000, clicks: 3600, conversions: 155, spend: 4900, revenue: 13800, ctr: 2.67, cvr: 4.31 },
    { date: '2024-01-05', impressions: 158000, clicks: 4500, conversions: 210, spend: 6500, revenue: 18500, ctr: 2.85, cvr: 4.67 },
    { date: '2024-01-06', impressions: 165000, clicks: 4800, conversions: 225, spend: 7200, revenue: 21000, ctr: 2.91, cvr: 4.69 },
    { date: '2024-01-07', impressions: 172000, clicks: 5200, conversions: 248, spend: 7800, revenue: 23500, ctr: 3.02, cvr: 4.77 },
  ];

  const totals = chartData.reduce((acc: any, curr: any) => ({
    impressions: (acc.impressions || 0) + curr.impressions,
    clicks: (acc.clicks || 0) + curr.clicks,
    conversions: (acc.conversions || 0) + curr.conversions,
    spend: (acc.spend || 0) + curr.spend,
    revenue: (acc.revenue || 0) + curr.revenue,
  }), {});

  totals.ctr = totals.impressions > 0 ? (totals.clicks / totals.impressions) * 100 : 0;
  totals.cvr = totals.clicks > 0 ? (totals.conversions / totals.clicks) * 100 : 0;
  totals.roas = totals.spend > 0 ? totals.revenue / totals.spend : 0;
  totals.cpa = totals.conversions > 0 ? totals.spend / totals.conversions : 0;

  const summaryCards = [
    { label: 'Impressions', value: formatNumber(totals.impressions), change: 12.5, trend: 'up' },
    { label: 'Clicks', value: formatNumber(totals.clicks), change: 8.3, trend: 'up' },
    { label: 'Conversions', value: formatNumber(totals.conversions), change: 15.2, trend: 'up' },
    { label: 'CTR', value: `${totals.ctr.toFixed(2)}%`, change: 2.1, trend: 'up' },
    { label: 'CVR', value: `${totals.cvr.toFixed(2)}%`, change: -1.5, trend: 'down' },
    { label: 'Spend', value: formatCurrency(totals.spend), change: 5.4, trend: 'up' },
    { label: 'Revenue', value: formatCurrency(totals.revenue), change: 18.2, trend: 'up' },
    { label: 'ROAS', value: `${totals.roas.toFixed(2)}x`, change: 12.1, trend: 'up' },
  ];

  const channelData = [
    { name: 'Display', value: 45, color: '#3B82F6' },
    { name: 'Search', value: 30, color: '#10B981' },
    { name: 'Video', value: 15, color: '#F59E0B' },
    { name: 'Native', value: 10, color: '#8B5CF6' },
  ];

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Analytics</h1>
          <p className="text-gray-500 mt-1">Deep dive into your advertising performance</p>
        </div>
        <div className="flex items-center gap-4">
          <button className="flex items-center px-4 py-2 bg-white border border-gray-200 rounded-lg hover:bg-gray-50">
            <Download className="w-5 h-5 mr-2" />
            Export
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 mb-6">
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-gray-400" />
            <input
              type="date"
              value={dateRange.start}
              onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
              className="px-3 py-2 border border-gray-200 rounded-lg text-sm"
            />
            <span className="text-gray-400">to</span>
            <input
              type="date"
              value={dateRange.end}
              onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
              className="px-3 py-2 border border-gray-200 rounded-lg text-sm"
            />
          </div>

          <select
            value={granularity}
            onChange={(e) => setGranularity(e.target.value as any)}
            className="px-4 py-2 border border-gray-200 rounded-lg text-sm"
          >
            <option value="hour">Hourly</option>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>

          <div className="flex items-center border border-gray-200 rounded-lg overflow-hidden">
            <button
              onClick={() => setViewType('chart')}
              className={`p-2 ${viewType === 'chart' ? 'bg-blue-50 text-blue-600' : 'text-gray-400'}`}
            >
              <BarChart3 className="w-5 h-5" />
            </button>
            <button
              onClick={() => setViewType('table')}
              className={`p-2 ${viewType === 'table' ? 'bg-blue-50 text-blue-600' : 'text-gray-400'}`}
            >
              <Table className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-4 mb-6">
        {summaryCards.map((card, index) => (
          <motion.div
            key={card.label}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.05 }}
            className="bg-white rounded-xl shadow-sm border border-gray-100 p-4"
          >
            <p className="text-xs text-gray-500 font-medium">{card.label}</p>
            <p className="text-lg font-bold text-gray-900 mt-1">{card.value}</p>
            <div className={`flex items-center text-xs mt-1 ${
              card.trend === 'up' ? 'text-green-600' : card.trend === 'down' ? 'text-red-600' : 'text-gray-500'
            }`}>
              {card.trend === 'up' ? <TrendingUp className="w-3 h-3 mr-1" /> : 
               card.trend === 'down' ? <TrendingDown className="w-3 h-3 mr-1" /> : 
               <Minus className="w-3 h-3 mr-1" />}
              {Math.abs(card.change)}%
            </div>
          </motion.div>
        ))}
      </div>

      {/* Main Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold text-gray-900">Performance Over Time</h2>
            <select
              value={metric}
              onChange={(e) => setMetric(e.target.value)}
              className="px-3 py-1.5 border border-gray-200 rounded-lg text-sm"
            >
              <option value="impressions">Impressions</option>
              <option value="clicks">Clicks</option>
              <option value="conversions">Conversions</option>
              <option value="spend">Spend</option>
              <option value="revenue">Revenue</option>
            </select>
          </div>
          
          {viewType === 'chart' ? (
            <ResponsiveContainer width="100%" height={350}>
              <AreaChart data={chartData}>
                <defs>
                  <linearGradient id="colorMetric" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="date" stroke="#9CA3AF" fontSize={12} />
                <YAxis stroke="#9CA3AF" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#fff',
                    border: '1px solid #E5E7EB',
                    borderRadius: '8px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey={metric}
                  stroke="#3B82F6"
                  fill="url(#colorMetric)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100">
                    <th className="text-left py-2 text-gray-500">Date</th>
                    <th className="text-right py-2 text-gray-500">Impressions</th>
                    <th className="text-right py-2 text-gray-500">Clicks</th>
                    <th className="text-right py-2 text-gray-500">CTR</th>
                    <th className="text-right py-2 text-gray-500">Conversions</th>
                    <th className="text-right py-2 text-gray-500">Spend</th>
                  </tr>
                </thead>
                <tbody>
                  {chartData.map((row: any) => (
                    <tr key={row.date} className="border-b border-gray-50">
                      <td className="py-2">{row.date}</td>
                      <td className="text-right py-2">{formatNumber(row.impressions)}</td>
                      <td className="text-right py-2">{formatNumber(row.clicks)}</td>
                      <td className="text-right py-2">{row.ctr.toFixed(2)}%</td>
                      <td className="text-right py-2">{formatNumber(row.conversions)}</td>
                      <td className="text-right py-2">{formatCurrency(row.spend)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </motion.div>

        {/* Channel Distribution */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <h2 className="text-lg font-semibold text-gray-900 mb-6">Channel Distribution</h2>
          <ResponsiveContainer width="100%" height={250}>
            <PieChart>
              <Pie
                data={channelData}
                cx="50%"
                cy="50%"
                innerRadius={60}
                outerRadius={90}
                paddingAngle={5}
                dataKey="value"
              >
                {channelData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip formatter={(value: number) => `${value}%`} />
            </PieChart>
          </ResponsiveContainer>
          <div className="space-y-2 mt-4">
            {channelData.map((channel) => (
              <div key={channel.name} className="flex items-center justify-between text-sm">
                <div className="flex items-center">
                  <div className="w-3 h-3 rounded-full mr-2" style={{ backgroundColor: channel.color }} />
                  <span className="text-gray-600">{channel.name}</span>
                </div>
                <span className="font-medium">{channel.value}%</span>
              </div>
            ))}
          </div>
        </motion.div>
      </div>

      {/* Comparison Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <h2 className="text-lg font-semibold text-gray-900 mb-6">Spend vs Revenue</h2>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="date" stroke="#9CA3AF" fontSize={12} />
              <YAxis stroke="#9CA3AF" fontSize={12} />
              <Tooltip formatter={(value: number) => formatCurrency(value)} />
              <Legend />
              <Bar dataKey="spend" name="Spend" fill="#F59E0B" radius={[4, 4, 0, 0]} />
              <Bar dataKey="revenue" name="Revenue" fill="#10B981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <h2 className="text-lg font-semibold text-gray-900 mb-6">CTR & CVR Trends</h2>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="date" stroke="#9CA3AF" fontSize={12} />
              <YAxis stroke="#9CA3AF" fontSize={12} />
              <Tooltip formatter={(value: number) => `${value.toFixed(2)}%`} />
              <Legend />
              <Line type="monotone" dataKey="ctr" name="CTR" stroke="#3B82F6" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="cvr" name="CVR" stroke="#8B5CF6" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </motion.div>
      </div>
    </div>
  );
};

export default Analytics;
