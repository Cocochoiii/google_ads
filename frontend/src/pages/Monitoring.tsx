// ============================================================================
// AdServe Pro - System Monitoring Page
// Real-time system health, metrics, and alerts
// ============================================================================

import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import {
  Activity, Server, Database, Cpu, HardDrive, Wifi, AlertTriangle,
  CheckCircle, XCircle, Clock, Zap, RefreshCw, Settings, Bell,
} from 'lucide-react';
import { api } from '../api/client';

interface ServiceStatus {
  name: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  latency: number;
  uptime: number;
  lastCheck: string;
}

interface Alert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  message: string;
  timestamp: string;
  acknowledged: boolean;
}

const Monitoring: React.FC = () => {
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshInterval, setRefreshInterval] = useState(10000);

  // Fetch health data
  const { data: health, isLoading: healthLoading, refetch: refetchHealth } = useQuery({
    queryKey: ['monitoring-health'],
    queryFn: () => api.get('/health'),
    refetchInterval: autoRefresh ? refreshInterval : false,
  });

  // Mock services data
  const services: ServiceStatus[] = [
    { name: 'API Server', status: 'healthy', latency: 12, uptime: 99.99, lastCheck: '2s ago' },
    { name: 'PostgreSQL', status: 'healthy', latency: 8, uptime: 99.98, lastCheck: '2s ago' },
    { name: 'Redis Cache', status: 'healthy', latency: 2, uptime: 99.99, lastCheck: '2s ago' },
    { name: 'Kafka', status: 'healthy', latency: 15, uptime: 99.95, lastCheck: '2s ago' },
    { name: 'ML Service', status: 'healthy', latency: 45, uptime: 99.90, lastCheck: '2s ago' },
    { name: 'Fraud Detection', status: 'healthy', latency: 5, uptime: 99.97, lastCheck: '2s ago' },
  ];

  // Mock alerts
  const alerts: Alert[] = [
    {
      id: '1',
      severity: 'warning',
      title: 'High Memory Usage',
      message: 'API Server memory usage exceeded 80% threshold',
      timestamp: '5 minutes ago',
      acknowledged: false,
    },
    {
      id: '2',
      severity: 'info',
      title: 'Deployment Complete',
      message: 'Version 2.5.0 deployed successfully',
      timestamp: '1 hour ago',
      acknowledged: true,
    },
  ];

  // Mock metrics
  const systemMetrics = {
    cpu: 45,
    memory: 68,
    disk: 52,
    network: 78,
    qps: 8542,
    activeConnections: 1247,
    cacheHitRate: 97.2,
    errorRate: 0.02,
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'healthy': return <CheckCircle className="w-5 h-5 text-green-500" />;
      case 'degraded': return <AlertTriangle className="w-5 h-5 text-yellow-500" />;
      case 'unhealthy': return <XCircle className="w-5 h-5 text-red-500" />;
      default: return <Activity className="w-5 h-5 text-gray-400" />;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'healthy': return 'bg-green-100 text-green-700 border-green-200';
      case 'degraded': return 'bg-yellow-100 text-yellow-700 border-yellow-200';
      case 'unhealthy': return 'bg-red-100 text-red-700 border-red-200';
      default: return 'bg-gray-100 text-gray-700 border-gray-200';
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'critical': return 'bg-red-100 text-red-700 border-l-red-500';
      case 'warning': return 'bg-yellow-100 text-yellow-700 border-l-yellow-500';
      case 'info': return 'bg-blue-100 text-blue-700 border-l-blue-500';
      default: return 'bg-gray-100 text-gray-700 border-l-gray-500';
    }
  };

  const MetricGauge: React.FC<{ label: string; value: number; unit: string; icon: React.ReactNode }> = ({
    label, value, unit, icon
  }) => {
    const getColor = () => {
      if (value >= 90) return 'text-red-500';
      if (value >= 70) return 'text-yellow-500';
      return 'text-green-500';
    };

    return (
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm text-gray-500">{label}</span>
          {icon}
        </div>
        <div className="flex items-end">
          <span className={`text-2xl font-bold ${getColor()}`}>{value}</span>
          <span className="text-sm text-gray-400 ml-1 mb-0.5">{unit}</span>
        </div>
        <div className="w-full bg-gray-100 rounded-full h-2 mt-2">
          <div
            className={`h-2 rounded-full transition-all ${
              value >= 90 ? 'bg-red-500' : value >= 70 ? 'bg-yellow-500' : 'bg-green-500'
            }`}
            style={{ width: `${Math.min(value, 100)}%` }}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">System Monitoring</h1>
          <p className="text-gray-500 mt-1">Real-time system health and performance metrics</p>
        </div>
        <div className="flex items-center gap-4">
          <label className="flex items-center text-sm text-gray-600">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded border-gray-300 mr-2"
            />
            Auto-refresh
          </label>
          <button
            onClick={() => refetchHealth()}
            className="p-2 bg-white border border-gray-200 rounded-lg hover:bg-gray-50"
          >
            <RefreshCw className="w-5 h-5 text-gray-600" />
          </button>
        </div>
      </div>

      {/* Overall Status */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className={`rounded-xl p-6 mb-6 ${
          health?.status === 'healthy' 
            ? 'bg-gradient-to-r from-green-500 to-emerald-600' 
            : 'bg-gradient-to-r from-yellow-500 to-orange-600'
        } text-white`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center">
            {health?.status === 'healthy' ? (
              <CheckCircle className="w-12 h-12 mr-4" />
            ) : (
              <AlertTriangle className="w-12 h-12 mr-4" />
            )}
            <div>
              <h2 className="text-2xl font-bold">
                {health?.status === 'healthy' ? 'All Systems Operational' : 'System Degraded'}
              </h2>
              <p className="text-white/80 mt-1">
                Last updated: {new Date().toLocaleTimeString()}
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-3xl font-bold">{health?.uptime || '99.99'}%</p>
            <p className="text-white/80">Uptime</p>
          </div>
        </div>
      </motion.div>

      {/* System Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <MetricGauge label="CPU Usage" value={systemMetrics.cpu} unit="%" icon={<Cpu className="w-5 h-5 text-gray-400" />} />
        <MetricGauge label="Memory Usage" value={systemMetrics.memory} unit="%" icon={<Server className="w-5 h-5 text-gray-400" />} />
        <MetricGauge label="Disk Usage" value={systemMetrics.disk} unit="%" icon={<HardDrive className="w-5 h-5 text-gray-400" />} />
        <MetricGauge label="Network I/O" value={systemMetrics.network} unit="%" icon={<Wifi className="w-5 h-5 text-gray-400" />} />
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          <p className="text-sm text-gray-500">Requests/sec</p>
          <p className="text-2xl font-bold text-gray-900">{systemMetrics.qps.toLocaleString()}</p>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          <p className="text-sm text-gray-500">Active Connections</p>
          <p className="text-2xl font-bold text-gray-900">{systemMetrics.activeConnections.toLocaleString()}</p>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          <p className="text-sm text-gray-500">Cache Hit Rate</p>
          <p className="text-2xl font-bold text-green-600">{systemMetrics.cacheHitRate}%</p>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          <p className="text-sm text-gray-500">Error Rate</p>
          <p className="text-2xl font-bold text-gray-900">{systemMetrics.errorRate}%</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Services Status */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Service Status</h2>
          <div className="space-y-3">
            {services.map((service) => (
              <div
                key={service.name}
                className="flex items-center justify-between p-3 bg-gray-50 rounded-lg"
              >
                <div className="flex items-center">
                  {getStatusIcon(service.status)}
                  <span className="font-medium text-gray-900 ml-3">{service.name}</span>
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <span className="text-gray-500">{service.latency}ms</span>
                  <span className="text-gray-500">{service.uptime}%</span>
                  <span className={`px-2 py-0.5 rounded-full text-xs ${getStatusColor(service.status)}`}>
                    {service.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </motion.div>

        {/* Recent Alerts */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="bg-white rounded-xl shadow-sm border border-gray-100 p-6"
        >
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-gray-900">Recent Alerts</h2>
            <Bell className="w-5 h-5 text-gray-400" />
          </div>
          <div className="space-y-3">
            {alerts.length === 0 ? (
              <p className="text-gray-500 text-center py-8">No active alerts</p>
            ) : (
              alerts.map((alert) => (
                <div
                  key={alert.id}
                  className={`p-4 rounded-lg border-l-4 ${getSeverityColor(alert.severity)} ${
                    alert.acknowledged ? 'opacity-60' : ''
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-medium">{alert.title}</h3>
                    <span className="text-xs text-gray-500">{alert.timestamp}</span>
                  </div>
                  <p className="text-sm mt-1 opacity-80">{alert.message}</p>
                </div>
              ))
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
};

export default Monitoring;
