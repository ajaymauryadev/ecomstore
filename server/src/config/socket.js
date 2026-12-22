import { Server } from 'socket.io';
import { verifyAccessToken } from '../utils/jwt.js';
import { logger } from './logger.js';
import { env } from './env.js';
import User from '../models/User.js';
import { hasCustomerStore } from '../services/customerProfile.service.js';
import Store from '../models/Store.js';
import RefreshToken from '../models/RefreshToken.js';
import { getEffectivePermissions } from '../constants/permissions.js';
import { hasCurrentStoreAccess, scopeUserToStore } from '../services/storeMembership.service.js';
import { evaluateStoredPolicy, permissionModule } from '../services/storePolicy.service.js';
import { registerVoiceSession } from '../services/voiceSession.service.js';
import { registerOpenrouterRealtime } from '../services/openrouterRealtime.js';

let io;

export const socketPermissions = (user) => getEffectivePermissions(user).filter((permission) => {
  if (!user.tenantId) return true;
  const module = permissionModule(permission);
  return !module || user.allowedStoreModules?.includes(module);
});
const permissionsKey = (user) => socketPermissions(user).sort().join('|');

export async function currentSocketUser(claims) {
  if (!claims.sessionId || !claims.exp || claims.exp * 1000 <= Date.now()) return null;
  const [user, activeSession] = await Promise.all([
    User.findById(claims.userId).select('+tokenVersion'),
    RefreshToken.exists({ userId: claims.userId, sessionId: claims.sessionId,
      isRevoked: false, expiresAt: { $gt: new Date() } }),
  ]);
  if (!activeSession || !user?.isActive || user.role !== claims.role ||
      Number(user.tokenVersion || 0) !== Number(claims.tokenVersion || 0) ||
      user.changedPasswordAfter(claims.iat)) return null;
  if (claims.tenantId) {
    const store = await Store.findById(claims.tenantId);
    if ((user.role === 'customer' ? !store || !await hasCustomerStore(user, store._id)
      : !await hasCurrentStoreAccess(user, store)) ||
        !(await evaluateStoredPolicy(store, { activity: 'socket' })).allowed) return null;
    user.allowedStoreModules = store.moduleSettings?.enabledModules ?? [];
    await scopeUserToStore(user, store);
    user.tenantId = store._id;
  }
  return user;
}

export const initSocket = (server) => {
  const allowedOrigins = env.CORS_ORIGINS.split(',').map(o => o.trim());
  if (env.isDevelopment) {
    allowedOrigins.push('http://localhost:5173', 'http://127.0.0.1:5173');
  }

  io = new Server(server, {
    cors: {
      origin: [...new Set(allowedOrigins)],
      methods: ['GET', 'POST'],
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingTimeout: 60000,
    pingInterval: 25000,
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));

    try {
      const decoded = verifyAccessToken(token);
      const user = await currentSocketUser(decoded);
      if (!user) return next(new Error('Invalid or expired token'));
      socket.user = decoded;
      socket.permissionsKey = permissionsKey(user);
      socket.permissions = socketPermissions(user);
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    registerVoiceSession(socket);
    registerOpenrouterRealtime(socket);
    logger.info(`Socket connected: ${socket.id} (user: ${socket.user?.userId})`);

    if (socket.user?.tenantId) {
      socket.join(`tenant:${socket.user.tenantId}`);
      socket.join(`tenant:${socket.user.tenantId}:role:${socket.user.role}`);
    }

    if (socket.user?.userId) {
      socket.join(`user:${socket.user.userId}`);
      if (socket.user.tenantId) socket.join(`user:${socket.user.userId}:tenant:${socket.user.tenantId}`);
      socket.join(`session:${socket.user.userId}:${socket.user.sessionId}`);
    }

    if (socket.user?.tenantId) for (const permission of socket.permissions) {
      socket.join(`tenant:${socket.user.tenantId}:permission:${permission}`);
    }

    if (socket.user?.role === 'super_admin') {
      socket.join('super_admin');
    }

    socket.on('join:tenant', async (tenantId) => {
      if (String(socket.user?.tenantId) === String(tenantId) &&
          await currentSocketUser(socket.user).catch(() => null)) {
        socket.join(`tenant:${tenantId}`);
      }
    });

    const expiresIn = Math.max(1, socket.user.exp * 1000 - Date.now());
    const expiry = setTimeout(() => socket.disconnect(true), expiresIn);
    const recheck = setInterval(async () => {
      try {
        const user = await currentSocketUser(socket.user);
        if (!user || permissionsKey(user) !== socket.permissionsKey) socket.disconnect(true);
      } catch { socket.disconnect(true); }
    }, 30_000);

    socket.on('disconnect', (reason) => {
      clearTimeout(expiry);
      clearInterval(recheck);
      logger.info(`Socket disconnected: ${socket.id} (${reason})`);
    });
  });

  return io;
};

export const getIO = () => {
  if (!io) throw new Error('Socket.IO not initialized');
  return io;
};

export const emitToTenant = (tenantId, event, data) => {
  getIO().to(`tenant:${tenantId}`).emit(event, data);
};

export const emitToTenantPermission = (tenantId, permission, event, data) => {
  getIO().to(`tenant:${tenantId}:permission:${permission}`).emit(event, data);
};

export const disconnectUserSockets = (userId) => {
  io?.in(`user:${userId}`).disconnectSockets(true);
};

export const disconnectSessionSockets = (userId, sessionId) => {
  if (sessionId) io?.in(`session:${userId}:${sessionId}`).disconnectSockets(true);
};

export const disconnectTenantSockets = (tenantId) => {
  io?.in(`tenant:${tenantId}`).disconnectSockets(true);
};

export const emitToUser = (userId, event, data, tenantId) => {
  if (!tenantId) throw new Error('Store ID required for user event');
  getIO().to(`user:${userId}:tenant:${tenantId}`).emit(event, data);
};

export const emitToPlatformUser = (userId, event, data) => {
  getIO().to(`user:${userId}`).emit(event, data);
};

export const emitToAll = (event, data) => {
  getIO().emit(event, data);
};

export const emitToTenantRoles = (tenantId, roles, event, data) => {
  getIO().to(roles.map((role) => `tenant:${tenantId}:role:${role}`)).emit(event, data);
};

export const emitToWorkers = (tenantId, event, data) =>
  emitToTenantRoles(tenantId, ['store_owner', 'staff', 'packer', 'delivery'], event,
    ['order:updated', 'packing:updated'].includes(event) ? {} : data);
