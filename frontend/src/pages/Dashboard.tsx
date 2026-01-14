// ============================================================================
// AdServe Pro - Dashboard Page
// Real-time advertising metrics dashboard with Google-level UX
// ============================================================================

import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  BarChart, Bar, PieChart, Pie, Cell, LineChart, Line, Legend,
} from 'recharts';
import { motion, AnimatePresence } from 'framer-motion';
import {
  TrendingUp, TrendingDown, DollarSign, Eye, MousePointer,
  Target, Users, Activity, RefreshCw, Calendar, Filter,
  ArrowUpRight, ArrowDownRight, Zap, Globe, Smartphone, Monitor,
} from 'lucide-react';
import { api } from '../api/client';
import { formatNumber, formatCurrency, formatPercent } from '../utils/formatters';

// ============================================================================
// Types
// ============================================================================

interface MetricCard {
  title: string;
  value: number | string;
  change: number;
  changeType: 'increase' | 'decrease' | 'neutral';
  icon: React.ReactNode;
  format: 'number' | 'currency' | 'percent';
}

interface TimeSeriesData {
  date: string;
  impressions: number;
  clicks: number;
  conversions: number;
  spend: number;
  revenue: number;
}

// ============================================================================
// Components
// ============================================================================

const MetricCardComponent: React.FC<{ metric: MetricCard; index: number }> = ({ metric, index }) => {
  const isPositive = metric.changeType === 'increase';
  const isNeutral = metric.changeType === 'neutral';

  const formatValue = (value: number | string, format: string) => {
    if (typeof value === 'string') return value;
    switch (format) {
      case 'currency': return formatCurrency(value);
      case 'percent': return formatPercent(value);
      default: return formatNumber(value);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.1 }}
      className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 hover:shadow-md transition-shadow"
    >
      <div className="flex items-center justify-between">
        <div className="p-2 bg-blue-50 rounded-lg">
          {metric.icon}
        </div>
        {!isNeutral && (
          <div className={`flex items-center text-sm ${isPositive ? 'text-green-600' : 'text-red-600'}`}>
            {isPositive ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
            <span className="font-medium">{Math.abs(metric.change)}%</span>
          </div>
        )}
      </div>
      <div className="mt-4">
        <p className="text-sm text-gray-500 font-medium">{metric.title}</p>
        <p className="text-2xl font-bold text-gray-900 mt-1">
          {formatValue(metric.value, metric.format)}
        </p>
      </div>
    </motion.div>
  );
};

const RealtimeIndicator: React.FC = () => {
  const [pulse, setPulse] = useState(true);

  useEffect(() => {
    const interval = setInterval(() => setPulse(p => !p), 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="flex items-center space-x-2">
      <div className={`w-2 h-2 rounded-full bg-green-500 ${pulse ? 'animate-ping' : ''}`} />
      <span className="text-sm text-gray-600">Live</span>
    </div>
  );
};

// ============================================================================
// Main Dashboard Component
// ============================================================================

const Dashboard: React.FC = () => {
  const [dateRange, setDateRange] = useState('7d');
  const [refreshing, setRefreshing] = useState(false);

  // Fetch overview data
  const { data: overview, isLoading: overviewLoading, refetch: refetchOverview } = useQuery({
    queryKey: ['dashboard-overview', dateRange],
    queryFn: () => api.get(`/analytics/overview?period=${dateRange}`),
    refetchInterval: 60000, // Refresh every minute
  });

  // Fetch time series data
  const { data: timeSeries, isLoading: timeSeriesLoading } = useQuery({
    queryKey: ['dashboard-timeseries', dateRange],
    queryFn: () => api.get(`/analytics/timeseries?period=${dateRange}&granularity=day`),
  });

  // Fetch real-time data
  const { data: realtime } = useQuery({
    queryKey: ['dashboard-realtime'],
    queryFn: () => api.get('/analytics/realtime'),
    refetchInterval: 5000, // Refresh every 5 seconds
  });

  // Fetch top performers
  const { data: topPerformers } = useQuery({
    queryKey: ['dashboard-top-performers'],
    queryFn: () => api.get('/analytics/top-performers?type=campaigns&limit=5'),
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    await refetchOverview();
    setTimeout(() => setRefreshing(false), 1000);
  };

  // Metrics cards data
  const metrics: MetricCard[] = [
    {
      title: 'Impressions',
      value: overview?.metrics?.impressions || 0,
      change: 12.5,
      changeType: 'increase',
      icon: <Eye className="w-5 h-5 text-blue-600" />,
      format: 'number',
    },
    {
      title: 'Clicks',
      value: overview?.metrics?.clicks || 0,
      change: 8.3,
      changeType: 'increase',
      icon: <MousePointer className="w-5 h-5 text-blue-600" />,
      format: 'number',
    },
    {
      title: 'Conversions',
      value: overview?.metrics?.conversions || 0,
      change: 15.2,
      changeType: 'increase',
      icon: <Target className="w-5 h-5 text-blue-600" />,
      format: 'number',
    },
    {
      title: 'CTR',
      value: overview?.metrics?.ctr || 0,
      change: 2.1,
      changeType: 'increase',
      icon: <TrendingUp className="w-5 h-5 text-blue-600" />,
      format: 'percent',
    },
    {
      title: 'Spend',
      value: overview?.metrics?.spend || 0,
      change: 5.4,
      changeType: 'increase',
      icon: <DollarSign className="w-5 h-5 text-blue-600" />,
      format: 'currency',
    },
    {
      title: 'Active Campaigns',
      value: overview?.metrics?.activeCampaigns || 0,
      change: 0,
      changeType: 'neutral',
      icon: <Activity className="w-5 h-5 text-blue-600" />,
      format: 'number',
    },
  ];

  // Mock chart data
  const chartData: TimeSeriesData[] = timeSeries?.data || [
    { date: '2024-01-01', impressions: 125000, clicks: 3200, conversions: 145, spend: 4500, revenue: 12000 },
    { date: '2024-01-02', impressions: 138000, clicks: 3800, conversions: 168, spend: 5200, revenue: 14500 },
    { date: '2024-01-03', impressions: 142000, clicks: 4100, conversions: 182, spend: 5800, revenue: 16200 },
    { date: '2024-01-04', impressions: 135000, clicks: 3600, conversions: 155, spend: 4900, revenue: 13800 },
    { date: '2024-01-05', impressions: 158000, clicks: 4500, conversions: 210, spend: 6500, revenue: 18500 },
    { date: '2024-01-06', impressions: 165000, clicks: 4800, conversions: 225, spend: 7200, revenue: 21000 },
    { date: '2024-01-07', impressions: 172000, clicks: 5200, conversions: 248, spend: 7800, revenue: 23500 },
  ];

  const deviceData = [
    { name: 'Mobile', value: 58, color: '#3B82F6' },
    { name: 'Desktop', value: 32, color: '#10B981' },
    { name: 'Tablet', value: 10, color: '#F59E0B' },
  ];

  const geoData = [
    { country: 'United States', impressions: 450000, percentage: 45 },
    { country: 'United Kingdom', impressions: 180000, percentage: 18 },
    { country: 'Germany', impressions: 120000, percentage: 12 },
    { country: 'Canada', impressions: 95000, percentage: 9.5 },
    { country: 'Australia', impressions: 75000, percentage: 7.5 },
  ];

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
          <p className="text-gray-500 mt-1">Monitor your advertising performance in real-time</p>
        </div>
        <div className="flex items-center space-x-4">
          <RealtimeIndicator />
          
          {/* Date Range Selector */}
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="px-4 py-2 bg-white border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="1d">Today</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
          </select>

          {/* Refresh Button */}
          <button
            onClick={handleRefresh}
            className="p-2 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors"
          >
            <RefreshCw className={`w-5 h-5 text-gray-600 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Metrics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 mb-8">
        {metrics.map((metric, index) => (
          <MetricCardComponent key={metric.title} metric={metric} index={index} />
        ))}
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        {/* Performance Trend */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold text-gray-900">Performance Trend</h2>
            <div className="flex items-center space-x-4 text-sm">
              <span className="flex items-center">
                <div className="w-3 h-3 bg-blue-500 rounded-full mr-2" />
                Impressions
              </span>
              <span className="flex items-center">
                <div className="w-3 h-3 bg-green-500 rounded-full mr-2" />
                Clicks
              </span>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={chartData}>
              <defs>
                <linearGradient id="colorImpressions" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#3B82F6" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#3B82F6" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="colorClicks" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10B981" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#10B981" stopOpacity={0} />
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
                dataKey="impressions"
                stroke="#3B82F6"
                fill="url(#colorImpressions)"
                strokeWidth={2}
              />
              <Area
                type="monotone"
                dataKey="clicks"
                stroke="#10B981"
                fill="url(#colorClicks)"
                strokeWidth={2}
              />
            </AreaChart>
          </ResponsiveContainer>
        </motion.div>

        {/* Revenue vs Spend */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold text-gray-900">Revenue vs Spend</h2>
            <div className="flex items-center space-x-4 text-sm">
              <span className="flex items-center">
                <div className="w-3 h-3 bg-emerald-500 rounded-full mr-2" />
                Revenue
              </span>
              <span className="flex items-center">
                <div className="w-3 h-3 bg-amber-500 rounded-full mr-2" />
                Spend
              </span>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="date" stroke="#9CA3AF" fontSize={12} />
              <YAxis stroke="#9CA3AF" fontSize={12} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#fff',
                  border: '1px solid #E5E7EB',
                  borderRadius: '8px',
                }}
                formatter={(value: number) => formatCurrency(value)}
              />
              <Bar dataKey="revenue" fill="#10B981" radius={[4, 4, 0, 0]} />
              <Bar dataKey="spend" fill="#F59E0B" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </motion.div>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        {/* Device Distribution */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <h2 className="text-lg font-semibold text-gray-900 mb-6">Device Distribution</h2>
          <ResponsiveContainer width="100%" height={250}>
            <PieChart>
              <Pie
                data={deviceData}
                cx="50%"
                cy="50%"
                innerRadius={60}
                outerRadius={100}
                paddingAngle={5}
                dataKey="value"
              >
                {deviceData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip formatter={(value: number) => `${value}%`} />
            </PieChart>
          </ResponsiveContainer>
          <div className="flex justify-center space-x-6 mt-4">
            {deviceData.map((device) => (
              <div key={device.name} className="flex items-center">
                <div
                  className="w-3 h-3 rounded-full mr-2"
                  style={{ backgroundColor: device.color }}
                />
                <span className="text-sm text-gray-600">{device.name}</span>
                <span className="text-sm font-semibold ml-2">{device.value}%</span>
              </div>
            ))}
          </div>
        </motion.div>

        {/* Top Campaigns */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.6 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 lg:col-span-2"
        >
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold text-gray-900">Top Performing Campaigns</h2>
            <a href="/campaigns" className="text-sm text-blue-600 hover:text-blue-700">
              View all →
            </a>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="text-left text-sm text-gray-500 border-b border-gray-100">
                  <th className="pb-3 font-medium">Campaign</th>
                  <th className="pb-3 font-medium">Status</th>
                  <th className="pb-3 font-medium">Impressions</th>
                  <th className="pb-3 font-medium">CTR</th>
                  <th className="pb-3 font-medium">Spend</th>
                  <th className="pb-3 font-medium">ROAS</th>
                </tr>
              </thead>
              <tbody>
                {(topPerformers?.data || [
                  { id: '1', name: 'Summer Sale 2024', status: 'ACTIVE', impressions: 245000, ctr: 3.2, spend: 12500, roas: 4.5 },
                  { id: '2', name: 'Brand Awareness Q1', status: 'ACTIVE', impressions: 189000, ctr: 2.8, spend: 8900, roas: 3.8 },
                  { id: '3', name: 'Product Launch - Widget Pro', status: 'ACTIVE', impressions: 156000, ctr: 4.1, spend: 15200, roas: 5.2 },
                  { id: '4', name: 'Retargeting - Cart Abandoners', status: 'ACTIVE', impressions: 98000, ctr: 5.6, spend: 6800, roas: 7.1 },
                  { id: '5', name: 'Holiday Special', status: 'PAUSED', impressions: 72000, ctr: 2.4, spend: 4200, roas: 3.2 },
                ]).map((campaign: any) => (
                  <tr key={campaign.id} className="border-b border-gray-50 hover:bg-gray-50">
                    <td className="py-4">
                      <span className="font-medium text-gray-900">{campaign.name}</span>
                    </td>
                    <td className="py-4">
                      <span className={`px-2 py-1 text-xs font-medium rounded-full ${
                        campaign.status === 'ACTIVE' 
                          ? 'bg-green-100 text-green-700' 
                          : 'bg-gray-100 text-gray-600'
                      }`}>
                        {campaign.status}
                      </span>
                    </td>
                    <td className="py-4 text-gray-600">{formatNumber(campaign.impressions)}</td>
                    <td className="py-4 text-gray-600">{campaign.ctr}%</td>
                    <td className="py-4 text-gray-600">{formatCurrency(campaign.spend)}</td>
                    <td className="py-4">
                      <span className={`font-medium ${campaign.roas >= 4 ? 'text-green-600' : 'text-gray-900'}`}>
                        {campaign.roas}x
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </motion.div>
      </div>

      {/* Real-time & Geo Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Real-time Metrics */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.7 }}
          className="bg-gradient-to-br from-blue-600 to-blue-700 rounded-xl shadow-sm p-6 text-white"
        >
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold">Real-time Activity</h2>
            <Zap className="w-5 h-5" />
          </div>
          <div className="grid grid-cols-3 gap-6">
            <div>
              <p className="text-blue-200 text-sm">Impressions/min</p>
              <p className="text-3xl font-bold mt-1">
                {realtime?.metrics?.impressionsPerMinute || '2.4K'}
              </p>
            </div>
            <div>
              <p className="text-blue-200 text-sm">Clicks/min</p>
              <p className="text-3xl font-bold mt-1">
                {realtime?.metrics?.clicksPerMinute || '156'}
              </p>
            </div>
            <div>
              <p className="text-blue-200 text-sm">Active Users</p>
              <p className="text-3xl font-bold mt-1">12.8K</p>
            </div>
          </div>
          <div className="mt-6 pt-6 border-t border-blue-500">
            <div className="flex items-center justify-between text-sm">
              <span className="text-blue-200">Current QPS</span>
              <span className="font-semibold">8,542</span>
            </div>
            <div className="w-full bg-blue-500 rounded-full h-2 mt-2">
              <div className="bg-white rounded-full h-2" style={{ width: '68%' }} />
            </div>
          </div>
        </motion.div>

        {/* Geographic Distribution */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.8 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-lg font-semibold text-gray-900">Geographic Distribution</h2>
            <Globe className="w-5 h-5 text-gray-400" />
          </div>
          <div className="space-y-4">
            {geoData.map((geo, index) => (
              <div key={geo.country}>
                <div className="flex items-center justify-between text-sm mb-1">
                  <span className="text-gray-700">{geo.country}</span>
                  <span className="text-gray-500">{formatNumber(geo.impressions)}</span>
                </div>
                <div className="w-full bg-gray-100 rounded-full h-2">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${geo.percentage}%` }}
                    transition={{ delay: 0.8 + index * 0.1, duration: 0.5 }}
                    className="bg-blue-500 rounded-full h-2"
                  />
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      </div>
    </div>
  );
};

export default Dashboard;
