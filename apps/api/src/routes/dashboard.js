import express from 'express';
import { dashboardSummary, dashboardRangeReport } from '../services/dashboard.js';

export function createDashboardRouter({ db }) {
  const router = express.Router();

  router.get('/admin/dashboard', (req, res) => {
    const month = req.query.month || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
    try {
      res.json(dashboardSummary(db, { month, source: req.query.source || 'ALL', branchId: req.query.branchId || 'ALL' }));
    } catch (error) {
      res.status(400).json({ message: error.message });
    }
  });

  router.get('/admin/dashboard/export', (req, res) => {
    try {
      res.json(dashboardRangeReport(db, { startDate: req.query.startDate, endDate: req.query.endDate, source: req.query.source || 'ALL', branchId: req.query.branchId || 'ALL' }));
    } catch (error) {
      res.status(400).json({ message: error.message });
    }
  });

  return router;
}
