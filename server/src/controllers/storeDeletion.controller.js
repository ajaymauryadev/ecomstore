import User from '../models/User.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/response.js';
import { executeStoreDeletion, previewStoreDeletion } from '../services/storeDeletion.service.js';

export const previewDeletion = asyncHandler(async (req, res) => {
  sendSuccess(res, await previewStoreDeletion(req.params.id));
});

const confirmDeletion = async (req, res, next, retry) => {
  if (req.body.confirmStoreId !== req.params.id || typeof req.body.password !== 'string' || !req.body.password) {
    return next(new AppError('Type the exact Store ID and reauthenticate.', 400));
  }
  const admin = await User.findById(req.user._id).select('+password');
  if (!admin || admin.role !== 'super_admin' || !await admin.comparePassword(req.body.password)) {
    return next(new AppError('Recent reauthentication failed.', 403));
  }
  const job = await executeStoreDeletion(req.params.id, req.user, req, { retry });
  sendSuccess(res, { storeId: req.params.id, status: job.state, step: job.step, completedAt: job.completedAt });
};

export const deleteArchivedStore = asyncHandler((req, res, next) => confirmDeletion(req, res, next, false));
export const retryStoreDeletion = asyncHandler((req, res, next) => confirmDeletion(req, res, next, true));
