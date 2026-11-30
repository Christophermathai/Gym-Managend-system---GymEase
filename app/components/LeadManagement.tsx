'use client';

import { useState, useEffect, useRef } from 'react';
import { useAuth } from './AuthContext';
import { toast } from 'sonner';
import { AnimatePresence } from 'framer-motion';
import LottieLoader from './LottieLoader';
import { ConfirmDialog } from './ConfirmDialog';
import { Loader2 } from 'lucide-react';

interface Lead {
  id: string;
  name: string;
  phone: string;
  email?: string;
  source: string;
  interest_level: string;
  status: string;
  created_at: string;
}

export function LeadManagement() {
  const { token } = useAuth();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<string>('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [formData, setFormData] = useState<Partial<Lead>>({});
  const [currentPage, setCurrentPage] = useState(1);
  const [totalLeads, setTotalLeads] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const submittingRef = useRef(false);
  const itemsPerPage = 100;

  useEffect(() => {
    fetchLeads();
  }, [status, currentPage]);

  const fetchLeads = async () => {
    try {
      setLoading(true);
      const offset = (currentPage - 1) * itemsPerPage;
      const url = status 
        ? `/api/leads?status=${status}&limit=${itemsPerPage}&offset=${offset}` 
        : `/api/leads?limit=${itemsPerPage}&offset=${offset}`;
      const response = await fetch(url, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data)) {
          setLeads(data);
          setTotalLeads(data.length);
        } else {
          setLeads(data.leads || []);
          setTotalLeads(data.total || 0);
        }
      } else {
        setLeads([]);
        setTotalLeads(0);
      }
    } catch (error) {
      toast.error('Failed to fetch leads');
    } finally {
      setLoading(false);
    }
  };

  const handleAdd = async () => {
    if (submittingRef.current) return;

    if (!formData.name || !formData.phone || !formData.source || !formData.interest_level) {
      toast.error('Please fill all required fields');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const response = await fetch('/api/leads', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify(formData),
      });

      if (response.ok) {
        toast.success('Lead added successfully');
        setShowAddModal(false);
        setFormData({});
        fetchLeads();
      } else {
        toast.error('Failed to add lead');
      }
    } catch (error) {
      toast.error('Error adding lead');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const [deleteId, setDeleteId] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    setDeleteId(id);
  };

  const confirmDelete = async () => {
    if (!deleteId || deleting) return;

    setDeleting(true);
    try {
      const response = await fetch(`/api/leads/${deleteId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      });

      if (response.ok) {
        toast.success('Lead deleted');
        fetchLeads();
      }
    } catch (error) {
      toast.error('Error deleting lead');
    } finally {
      setDeleting(false);
      setDeleteId(null);
    }
  };

  if (loading) return (
    <div className="flex justify-center items-center min-h-[260px] sm:min-h-[340px]">
      <AnimatePresence>
        <LottieLoader size={96} key="lead-loader" />
      </AnimatePresence>
    </div>
  );

  return (
    <div className="p-4 sm:p-6 bg-obsidian-800 border border-obsidian-600 rounded-lg shadow-lg">
      <div className="flex flex-wrap justify-between items-center gap-3 mb-5 sm:mb-6 border-b border-obsidian-700 pb-4">
        <h2 className="text-xl sm:text-2xl font-bold text-industrial-50 font-sans tracking-tight">Leads</h2>
        <button
          onClick={() => setShowAddModal(true)}
          className="px-3.5 sm:px-4 py-2 bg-electric-500 text-white rounded hover:bg-electric-600 transition-colors flex items-center gap-2 text-xs sm:text-sm font-medium"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4"></path></svg>
          Add Lead
        </button>
      </div>

      {/* Status Filter */}
      <div className="mb-5 sm:mb-6 w-full sm:max-w-xs">
        <label className="block text-xs font-bold text-industrial-400 uppercase tracking-wider mb-1.5 border-l-2 border-electric-500 pl-2">Status Filter</label>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setCurrentPage(1);
          }}
          className="w-full px-3 py-2.5 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none text-sm"
        >
          <option value="">All Status</option>
          <option value="new">New</option>
          <option value="contacted">Contacted</option>
          <option value="interested">Interested</option>
          <option value="converted">Converted</option>
          <option value="lost">Lost</option>
        </select>
      </div>

      {/* Mobile Lead Cards */}
      <div className="md:hidden space-y-3">
        {leads.length > 0 ? (
          leads.map((lead) => (
            <div key={lead.id} className="p-4 bg-obsidian-900 border border-obsidian-700 rounded-lg space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-industrial-50 break-words">{lead.name}</p>
                  <p className="font-mono text-xs text-industrial-300 mt-0.5">{lead.phone}</p>
                  {lead.email && <p className="text-xs text-industrial-400 truncate">{lead.email}</p>}
                </div>
                <span className={`px-2 py-0.5 border text-[10px] font-bold uppercase tracking-wider rounded-[2px] shrink-0 ${lead.interest_level === 'hot' ? 'bg-red-500/10 border-red-500/30 text-red-500' :
                  lead.interest_level === 'warm' ? 'bg-steelgold-500/10 border-steelgold-500/30 text-steelgold-500' :
                    'bg-electric-500/10 border-electric-500/30 text-electric-500'
                  }`}>
                  {lead.interest_level}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-obsidian-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 bg-obsidian-700 border border-obsidian-600 text-industrial-300 text-[10px] font-bold uppercase tracking-wider rounded-[2px]">
                    {lead.status}
                  </span>
                  <span className="text-xs capitalize text-industrial-400">{lead.source}</span>
                </div>
                <button
                  onClick={() => handleDelete(lead.id)}
                  className="px-3 py-1.5 bg-red-500/10 text-red-500 border border-red-500/30 rounded text-xs font-bold tracking-wider uppercase"
                >
                  DEL
                </button>
              </div>
            </div>
          ))
        ) : (
          <div className="p-8 text-center text-industrial-400 font-mono text-xs border border-obsidian-700 border-dashed rounded">
            [ NO LEADS FOUND IN DATABASE ]
          </div>
        )}
      </div>

      {/* Desktop Leads Table */}
      <div className="hidden md:block overflow-x-auto border border-obsidian-600 rounded">
        <table className="w-full text-sm text-left">
          <thead className="bg-obsidian-900 border-b border-obsidian-600">
            <tr>
              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Name</th>
              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Phone</th>
              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Email</th>
              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Source</th>
              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Level</th>
              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px]">Status</th>
              <th className="px-4 py-3 font-semibold text-industrial-400 uppercase tracking-widest text-[10px] text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-obsidian-700/50">
            {leads.length > 0 ? (
              leads.map((lead) => (
                <tr key={lead.id} className="hover:bg-obsidian-700/30 transition-colors group">
                  <td className="px-4 py-3 text-industrial-50 font-medium">{lead.name}</td>
                  <td className="px-4 py-3 font-mono text-industrial-300">{lead.phone}</td>
                  <td className="px-4 py-3 text-industrial-400">{lead.email || '-'}</td>
                  <td className="px-4 py-3 capitalize text-industrial-300">{lead.source}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-1 border text-[10px] font-bold uppercase tracking-wider rounded-[2px] ${lead.interest_level === 'hot' ? 'bg-red-500/10 border-red-500/30 text-red-500' :
                      lead.interest_level === 'warm' ? 'bg-steelgold-500/10 border-steelgold-500/30 text-steelgold-500' :
                        'bg-electric-500/10 border-electric-500/30 text-electric-500'
                      }`}>
                      {lead.interest_level}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-1 bg-obsidian-700 border border-obsidian-600 text-industrial-300 text-[10px] font-bold uppercase tracking-wider rounded-[2px] inline-block">
                      {lead.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={() => handleDelete(lead.id)}
                        className="px-3 py-1.5 bg-red-500/10 text-red-500 border border-red-500/30 rounded text-xs font-bold tracking-wider hover:bg-red-500/20 transition-colors uppercase"
                      >
                        DEL
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7} className="p-8 text-center text-industrial-400 font-mono text-xs">
                  [ NO LEADS FOUND IN DATABASE ]
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Controls */}
      {totalLeads > itemsPerPage && (
        <div className="flex flex-col sm:flex-row justify-between items-center gap-3 mt-4 pt-4 border-t border-obsidian-700 font-mono text-xs">
          <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-start">
            <button
              onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
              disabled={currentPage === 1}
              className="px-3 py-1.5 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-300 hover:text-industrial-50 transition-colors disabled:opacity-30 disabled:pointer-events-none"
            >
              ← PREV
            </button>
            <span className="text-industrial-400 sm:hidden">
              {currentPage} / {Math.ceil(totalLeads / itemsPerPage)}
            </span>
            <button
              onClick={() => setCurrentPage(prev => Math.min(prev + 1, Math.ceil(totalLeads / itemsPerPage)))}
              disabled={currentPage >= Math.ceil(totalLeads / itemsPerPage)}
              className="px-3 py-1.5 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-300 hover:text-industrial-50 transition-colors disabled:opacity-30 disabled:pointer-events-none sm:hidden"
            >
              NEXT →
            </button>
          </div>
          <span className="hidden sm:inline text-industrial-400">
            PAGE {currentPage} OF {Math.ceil(totalLeads / itemsPerPage)} ({totalLeads} TOTAL LEAD{totalLeads > 1 ? 'S' : ''})
          </span>
          <button
            onClick={() => setCurrentPage(prev => Math.min(prev + 1, Math.ceil(totalLeads / itemsPerPage)))}
            disabled={currentPage >= Math.ceil(totalLeads / itemsPerPage)}
            className="hidden sm:inline-block px-3 py-1.5 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-300 hover:text-industrial-50 transition-colors disabled:opacity-30 disabled:pointer-events-none"
          >
            NEXT →
          </button>
        </div>
      )}

      {/* Add Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-obsidian-900/80 flex items-center justify-center z-50 backdrop-blur-sm p-3 sm:p-4">
          <div className="bg-obsidian-800 border border-obsidian-600 rounded-lg shadow-2xl p-4 sm:p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto">
            <h3 className="text-xl font-bold mb-6 text-industrial-50 border-b border-obsidian-700 pb-2">Add Lead</h3>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-industrial-400 uppercase mb-1 border-l-2 border-electric-500 pl-2">Name *</label>
                <input
                  type="text"
                  value={formData.name || ''}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-industrial-400 uppercase mb-1 border-l-2 border-electric-500 pl-2">Phone *</label>
                <input
                  type="tel"
                  value={formData.phone || ''}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-industrial-400 uppercase mb-1">Email</label>
                <input
                  type="email"
                  value={formData.email || ''}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-industrial-400 uppercase mb-1 border-l-2 border-electric-500 pl-2">Source *</label>
                  <select
                    value={formData.source || ''}
                    onChange={(e) => setFormData({ ...formData, source: e.target.value })}
                    className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none"
                  >
                    <option value="">Select source</option>
                    <option value="walk_in">Walk-in</option>
                    <option value="referral">Referral</option>
                    <option value="online">Online</option>
                    <option value="phone">Phone</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-industrial-400 uppercase mb-1 border-l-2 border-electric-500 pl-2">Interest Level *</label>
                  <select
                    value={formData.interest_level || ''}
                    onChange={(e) => setFormData({ ...formData, interest_level: e.target.value })}
                    className="w-full px-3 py-2 bg-obsidian-900 border border-obsidian-600 rounded text-industrial-50 focus:border-electric-500 focus:outline-none"
                  >
                    <option value="">Select level</option>
                    <option value="hot">Hot</option>
                    <option value="warm">Warm</option>
                    <option value="cold">Cold</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-4 border-t border-obsidian-700 flex justify-end space-x-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 bg-obsidian-700 text-industrial-300 border border-obsidian-600 rounded hover:text-industrial-50 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={handleAdd}
                disabled={submitting}
                className="px-4 py-2 bg-electric-500 text-white rounded hover:bg-electric-600 text-sm font-medium transition-colors flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    ADDING LEAD...
                  </>
                ) : (
                  'ADD LEAD'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!deleteId}
        title="Delete Lead?"
        message="This lead will be permanently deleted. This action cannot be undone."
        confirmLabel="DELETE"
        loadingLabel="DELETING..."
        loading={deleting}
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => { if (!deleting) setDeleteId(null); }}
      />
    </div>
  );
}
