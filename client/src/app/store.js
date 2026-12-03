import { combineReducers, configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { baseApi, cancelPendingRequests } from '../api/baseApi';
import authReducer, { selectSessionEpoch, setCredentials, clearCredentials } from '../features/auth/authSlice';
import cartReducer from '../features/cart/cartSlice';
import { cartDraftMiddleware } from '../features/cart/cartDraftMiddleware';
import savedDataReducer from '../offline/savedDataSlice';
import { savedDataMiddleware } from '../offline/savedData';

const reducers = combineReducers({
  [baseApi.reducerPath]: baseApi.reducer,
  auth: authReducer,
  cart: cartReducer,
  savedData: savedDataReducer,
});

export function sessionReducer(state, action) {
  const next = reducers(state, action);
  if (!state || selectSessionEpoch(state) === selectSessionEpoch(next)) return next;
  return { ...next,
    cart: cartReducer(undefined, { type: '@@scope/reset-cart' }),
    [baseApi.reducerPath]: baseApi.reducer(undefined, baseApi.util.resetApiState()) };
}

export const sessionCacheMiddleware = ({ dispatch, getState }) => (next) => (action) => {
  const epoch = selectSessionEpoch(getState());
  const result = next(action);
  if (action.type === setCredentials.type || action.type === clearCredentials.type) {
    try {
      const selected = action.type === setCredentials.type ? action.payload.store?._id : null;
      if (selected) sessionStorage.setItem('smart-kirana-selected-store', String(selected));
      else sessionStorage.removeItem('smart-kirana-selected-store');
    } catch { /* The tab still holds its verified in-memory context. */ }
  }
  if (selectSessionEpoch(getState()) !== epoch) {
    cancelPendingRequests();
    dispatch(baseApi.util.resetApiState());
  }
  return result;
};

export const store = configureStore({
  reducer: sessionReducer,
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: {
        ignoredActions: [baseApi.util.resetApiState.type],
      },
    }).concat(sessionCacheMiddleware, savedDataMiddleware, cartDraftMiddleware, baseApi.middleware),
  devTools: import.meta.env.DEV,
});

setupListeners(store.dispatch);
