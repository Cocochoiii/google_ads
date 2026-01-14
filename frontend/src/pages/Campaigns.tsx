// ============================================================================
// AdServe Pro - Campaigns Management Page
// Full CRUD operations with advanced filtering and bulk actions
// ============================================================================

import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, Routes, Route } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import {
  Plus, Search, Filter, MoreVertical, Edit2, Trash2, Pause, Play,
  Copy, Download, Upload, ChevronDown, Check, X, Eye, TrendingUp,
  Calendar, DollarSign, Target, BarChart3, Settings, Archive,
} from 'lucide-react';
import { api } from '../api/client';
import { formatCurrency, formatNumber, formatDate } from '../utils/formatters';

// ============================================================================
// Types
// ============================================================================

interface Campaign {
  id: string;
  name: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ARCHIVED' | 'ENDED';
  objective: string;
  type: string;
  budgetAmount: number;
  spentAmount: number;
  startDate: string;
  endDate?: string;
  metrics?: {
    impressions: number;
    clicks: number;
    conversions: number;
    ctr: number;
    cvr: number;
    cpa: number;
  };
  account?: { name: string };
  _count?: { ads: number; adGroups: number };
}

// ============================================================================
// Campaign List Component
// ============================================================================

const CampaignList: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedCampaigns, setSelectedCampaigns] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(false);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const limit = 20;

  // Fetch campaigns
  const { data, isLoading, error } = useQuery({
    queryKey: ['campaigns', { search, statusFilter, sortBy, sortOrder, page }],
    queryFn: () => api.get('/campaigns', {
      params: {
        search: search || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        sortBy,
        sortOrder,
        page,
        limit,
      },
    }),
  });

  // Bulk operations mutation
  const bulkMutation = useMutation({
    mutationFn: (data: { campaignIds: string[]; operation: string }) =>
      api.post('/campaigns/bulk', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      setSelectedCampaigns(new Set());
      toast.success('Campaigns updated successfully');
    },
    onError: () => {
      toast.error('Failed to update campaigns');
    },
  });

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/campaigns/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      toast.success('Campaign deleted');
    },
  });

  const campaigns: Campaign[] = data?.data || [];
  const pagination = data?.pagination || { total: 0, pages: 1 };

  const toggleSelect = (id: string) => {
    const newSelected = new Set(selectedCampaigns);
    if (newSelected.has(id)) {
      newSelected.delete(id);
    } else {
      newSelected.add(id);
    }
    setSelectedCampaigns(newSelected);
  };

  const toggleSelectAll = () => {
    if (selectedCampaigns.size === campaigns.length) {
      setSelectedCampaigns(new Set());
    } else {
      setSelectedCampaigns(new Set(campaigns.map(c => c.id)));
    }
  };

  const handleBulkAction = (action: string) => {
    if (selectedCampaigns.size === 0) return;
    bulkMutation.mutate({
      campaignIds: Array.from(selectedCampaigns),
      operation: action,
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'ACTIVE': return 'bg-green-100 text-green-700';
      case 'PAUSED': return 'bg-yellow-100 text-yellow-700';
      case 'DRAFT': return 'bg-gray-100 text-gray-600';
      case 'ARCHIVED': return 'bg-red-100 text-red-700';
      case 'ENDED': return 'bg-purple-100 text-purple-700';
      default: return 'bg-gray-100 text-gray-600';
    }
  };

  const getBudgetProgress = (spent: number, budget: number) => {
    const percentage = budget > 0 ? (spent / budget) * 100 : 0;
    let color = 'bg-blue-500';
    if (percentage >= 90) color = 'bg-red-500';
    else if (percentage >= 70) color = 'bg-yellow-500';
    return { percentage: Math.min(percentage, 100), color };
  };

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Campaigns</h1>
          <p className="text-gray-500 mt-1">Manage and optimize your advertising campaigns</p>
        </div>
        <button
          onClick={() => navigate('/campaigns/new')}
          className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
        >
          <Plus className="w-5 h-5 mr-2" />
          Create Campaign
        </button>
      </div>

      {/* Filters Bar */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 mb-6">
        <div className="flex items-center gap-4">
          {/* Search */}
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
            <input
              type="text"
              placeholder="Search campaigns..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="all">All Status</option>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
            <option value="DRAFT">Draft</option>
            <option value="ARCHIVED">Archived</option>
          </select>

          {/* Sort */}
          <select
            value={`${sortBy}-${sortOrder}`}
            onChange={(e) => {
              const [by, order] = e.target.value.split('-');
              setSortBy(by);
              setSortOrder(order as 'asc' | 'desc');
            }}
            className="px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="createdAt-desc">Newest First</option>
            <option value="createdAt-asc">Oldest First</option>
            <option value="name-asc">Name A-Z</option>
            <option value="name-desc">Name Z-A</option>
            <option value="spentAmount-desc">Highest Spend</option>
            <option value="budgetAmount-desc">Highest Budget</option>
          </select>

          {/* More Filters */}
          <button
            onClick={() => setShowFilters(!showFilters)}
            className="flex items-center px-4 py-2 border border-gray-200 rounded-lg hover:bg-gray-50"
          >
            <Filter className="w-5 h-5 mr-2" />
            Filters
          </button>
        </div>

        {/* Bulk Actions */}
        <AnimatePresence>
          {selectedCampaigns.size > 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="flex items-center gap-4 mt-4 pt-4 border-t border-gray-100"
            >
              <span className="text-sm text-gray-600">
                {selectedCampaigns.size} selected
              </span>
              <button
                onClick={() => handleBulkAction('pause')}
                className="flex items-center px-3 py-1.5 text-sm bg-yellow-50 text-yellow-700 rounded-lg hover:bg-yellow-100"
              >
                <Pause className="w-4 h-4 mr-1" /> Pause
              </button>
              <button
                onClick={() => handleBulkAction('resume')}
                className="flex items-center px-3 py-1.5 text-sm bg-green-50 text-green-700 rounded-lg hover:bg-green-100"
              >
                <Play className="w-4 h-4 mr-1" /> Resume
              </button>
              <button
                onClick={() => handleBulkAction('archive')}
                className="flex items-center px-3 py-1.5 text-sm bg-gray-50 text-gray-700 rounded-lg hover:bg-gray-100"
              >
                <Archive className="w-4 h-4 mr-1" /> Archive
              </button>
              <button
                onClick={() => setSelectedCampaigns(new Set())}
                className="text-sm text-gray-500 hover:text-gray-700"
              >
                Clear selection
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Campaign Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <table className="w-full">
          <thead className="bg-gray-50 border-b border-gray-100">
            <tr>
              <th className="px-4 py-3 text-left">
                <input
                  type="checkbox"
                  checked={selectedCampaigns.size === campaigns.length && campaigns.length > 0}
                  onChange={toggleSelectAll}
                  className="rounded border-gray-300"
                />
              </th>
              <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">Campaign</th>
              <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">Status</th>
              <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">Budget</th>
              <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">Impressions</th>
              <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">CTR</th>
              <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">Conversions</th>
              <th className="px-4 py-3 text-left text-sm font-medium text-gray-600">Actions</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-gray-500">
                  Loading campaigns...
                </td>
              </tr>
            ) : campaigns.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-gray-500">
                  No campaigns found. Create your first campaign to get started.
                </td>
              </tr>
            ) : (
              campaigns.map((campaign) => {
                const budgetProgress = getBudgetProgress(campaign.spentAmount, campaign.budgetAmount);
                return (
                  <tr
                    key={campaign.id}
                    className="border-b border-gray-50 hover:bg-gray-50 transition-colors"
                  >
                    <td className="px-4 py-4">
                      <input
                        type="checkbox"
                        checked={selectedCampaigns.has(campaign.id)}
                        onChange={() => toggleSelect(campaign.id)}
                        className="rounded border-gray-300"
                      />
                    </td>
                    <td className="px-4 py-4">
                      <div>
                        <button
                          onClick={() => navigate(`/campaigns/${campaign.id}`)}
                          className="font-medium text-gray-900 hover:text-blue-600"
                        >
                          {campaign.name}
                        </button>
                        <div className="flex items-center gap-2 mt-1 text-sm text-gray-500">
                          <span>{campaign.objective}</span>
                          <span>•</span>
                          <span>{campaign._count?.ads || 0} ads</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStatusColor(campaign.status)}`}>
                        {campaign.status}
                      </span>
                    </td>
                    <td className="px-4 py-4">
                      <div>
                        <div className="flex items-center justify-between text-sm mb-1">
                          <span className="text-gray-600">
                            {formatCurrency(campaign.spentAmount)} / {formatCurrency(campaign.budgetAmount)}
                          </span>
                        </div>
                        <div className="w-32 bg-gray-100 rounded-full h-1.5">
                          <div
                            className={`${budgetProgress.color} rounded-full h-1.5 transition-all`}
                            style={{ width: `${budgetProgress.percentage}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-gray-600">
                      {formatNumber(campaign.metrics?.impressions || 0)}
                    </td>
                    <td className="px-4 py-4">
                      <span className={`font-medium ${(campaign.metrics?.ctr || 0) >= 3 ? 'text-green-600' : 'text-gray-600'}`}>
                        {(campaign.metrics?.ctr || 0).toFixed(2)}%
                      </span>
                    </td>
                    <td className="px-4 py-4 text-gray-600">
                      {formatNumber(campaign.metrics?.conversions || 0)}
                    </td>
                    <td className="px-4 py-4">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => navigate(`/campaigns/${campaign.id}`)}
                          className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded"
                          title="View"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => navigate(`/campaigns/${campaign.id}/edit`)}
                          className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded"
                          title="Edit"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => {
                            if (confirm('Are you sure you want to delete this campaign?')) {
                              deleteMutation.mutate(campaign.id);
                            }
                          }}
                          className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* Pagination */}
        {pagination.pages > 1 && (
          <div className="px-4 py-3 border-t border-gray-100 flex items-center justify-between">
            <span className="text-sm text-gray-500">
              Showing {(page - 1) * limit + 1} - {Math.min(page * limit, pagination.total)} of {pagination.total}
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-3 py-1 border border-gray-200 rounded hover:bg-gray-50 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                onClick={() => setPage(p => Math.min(pagination.pages, p + 1))}
                disabled={page === pagination.pages}
                className="px-3 py-1 border border-gray-200 rounded hover:bg-gray-50 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

// ============================================================================
// Create Campaign Component
// ============================================================================

const CreateCampaign: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(1);
  const [formData, setFormData] = useState({
    name: '',
    objective: 'CONVERSIONS',
    type: 'DISPLAY',
    budgetType: 'DAILY',
    budgetAmount: 100,
    biddingStrategy: 'MAXIMIZE_CLICKS',
    targetCpa: '',
    maxCpc: '',
    startDate: new Date().toISOString().split('T')[0],
    endDate: '',
    geoTargets: [] as string[],
    deviceTargets: ['mobile', 'desktop', 'tablet'],
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => api.post('/campaigns', data),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['campaigns'] });
      toast.success('Campaign created successfully');
      navigate(`/campaigns/${response.id}`);
    },
    onError: () => {
      toast.error('Failed to create campaign');
    },
  });

  const handleSubmit = () => {
    createMutation.mutate({
      ...formData,
      budgetAmount: parseFloat(formData.budgetAmount.toString()),
      targetCpa: formData.targetCpa ? parseFloat(formData.targetCpa) : undefined,
      maxCpc: formData.maxCpc ? parseFloat(formData.maxCpc) : undefined,
      startDate: new Date(formData.startDate).toISOString(),
      endDate: formData.endDate ? new Date(formData.endDate).toISOString() : undefined,
      accountId: 'default-account', // Would come from context in real app
    });
  };

  const objectives = [
    { value: 'CONVERSIONS', label: 'Conversions', description: 'Drive valuable actions on your website' },
    { value: 'AWARENESS', label: 'Brand Awareness', description: 'Increase visibility and reach' },
    { value: 'TRAFFIC', label: 'Website Traffic', description: 'Get more visitors to your website' },
    { value: 'ENGAGEMENT', label: 'Engagement', description: 'Get more interactions with your content' },
    { value: 'LEADS', label: 'Lead Generation', description: 'Collect leads for your business' },
    { value: 'SALES', label: 'Sales', description: 'Drive online or in-store sales' },
  ];

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-3xl mx-auto">
        {/* Header */}
        <div className="mb-8">
          <button
            onClick={() => navigate('/campaigns')}
            className="text-gray-500 hover:text-gray-700 mb-4"
          >
            ← Back to Campaigns
          </button>
          <h1 className="text-2xl font-bold text-gray-900">Create New Campaign</h1>
        </div>

        {/* Progress Steps */}
        <div className="flex items-center mb-8">
          {[1, 2, 3].map((s) => (
            <React.Fragment key={s}>
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center ${
                  step >= s ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-600'
                }`}
              >
                {step > s ? <Check className="w-5 h-5" /> : s}
              </div>
              {s < 3 && (
                <div className={`flex-1 h-1 mx-2 ${step > s ? 'bg-blue-600' : 'bg-gray-200'}`} />
              )}
            </React.Fragment>
          ))}
        </div>

        {/* Form Steps */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          {step === 1 && (
            <div>
              <h2 className="text-lg font-semibold mb-6">Campaign Objective</h2>
              <div className="grid grid-cols-2 gap-4">
                {objectives.map((obj) => (
                  <button
                    key={obj.value}
                    onClick={() => setFormData({ ...formData, objective: obj.value })}
                    className={`p-4 border-2 rounded-lg text-left transition-colors ${
                      formData.objective === obj.value
                        ? 'border-blue-600 bg-blue-50'
                        : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <div className="font-medium text-gray-900">{obj.label}</div>
                    <div className="text-sm text-gray-500 mt-1">{obj.description}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-6">
              <h2 className="text-lg font-semibold mb-6">Campaign Details</h2>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Campaign Name
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Enter campaign name"
                  className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Budget Type
                  </label>
                  <select
                    value={formData.budgetType}
                    onChange={(e) => setFormData({ ...formData, budgetType: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="DAILY">Daily Budget</option>
                    <option value="LIFETIME">Lifetime Budget</option>
                    <option value="MONTHLY">Monthly Budget</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Budget Amount ($)
                  </label>
                  <input
                    type="number"
                    value={formData.budgetAmount}
                    onChange={(e) => setFormData({ ...formData, budgetAmount: parseFloat(e.target.value) })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={formData.startDate}
                    onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    End Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={formData.endDate}
                    onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-6">
              <h2 className="text-lg font-semibold mb-6">Bidding Strategy</h2>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Bidding Strategy
                </label>
                <select
                  value={formData.biddingStrategy}
                  onChange={(e) => setFormData({ ...formData, biddingStrategy: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="MAXIMIZE_CLICKS">Maximize Clicks</option>
                  <option value="MAXIMIZE_CONVERSIONS">Maximize Conversions</option>
                  <option value="TARGET_CPA">Target CPA</option>
                  <option value="TARGET_ROAS">Target ROAS</option>
                  <option value="MANUAL_CPC">Manual CPC</option>
                </select>
              </div>

              {formData.biddingStrategy === 'TARGET_CPA' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Target CPA ($)
                  </label>
                  <input
                    type="number"
                    value={formData.targetCpa}
                    onChange={(e) => setFormData({ ...formData, targetCpa: e.target.value })}
                    placeholder="Enter target cost per acquisition"
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              {formData.biddingStrategy === 'MANUAL_CPC' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Max CPC ($)
                  </label>
                  <input
                    type="number"
                    value={formData.maxCpc}
                    onChange={(e) => setFormData({ ...formData, maxCpc: e.target.value })}
                    placeholder="Enter maximum cost per click"
                    className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Device Targeting
                </label>
                <div className="flex gap-4">
                  {['mobile', 'desktop', 'tablet'].map((device) => (
                    <label key={device} className="flex items-center">
                      <input
                        type="checkbox"
                        checked={formData.deviceTargets.includes(device)}
                        onChange={(e) => {
                          const newDevices = e.target.checked
                            ? [...formData.deviceTargets, device]
                            : formData.deviceTargets.filter(d => d !== device);
                          setFormData({ ...formData, deviceTargets: newDevices });
                        }}
                        className="rounded border-gray-300 mr-2"
                      />
                      <span className="capitalize">{device}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Navigation Buttons */}
          <div className="flex justify-between mt-8 pt-6 border-t border-gray-100">
            <button
              onClick={() => step > 1 ? setStep(step - 1) : navigate('/campaigns')}
              className="px-4 py-2 text-gray-600 hover:text-gray-900"
            >
              {step > 1 ? 'Previous' : 'Cancel'}
            </button>
            <button
              onClick={() => step < 3 ? setStep(step + 1) : handleSubmit()}
              disabled={step === 2 && !formData.name}
              className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {step < 3 ? 'Continue' : 'Create Campaign'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// Main Campaigns Component with Routing
// ============================================================================

const Campaigns: React.FC = () => {
  return (
    <Routes>
      <Route path="/" element={<CampaignList />} />
      <Route path="/new" element={<CreateCampaign />} />
      <Route path="/:id" element={<CampaignList />} />
      <Route path="/:id/edit" element={<CreateCampaign />} />
    </Routes>
  );
};

export default Campaigns;
