import { baseApi } from '../../api/baseApi';

const superAdminApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getSystemStats: builder.query({
      query: () => '/super-admin/stats',
      providesTags: [{ type: 'SuperAdmin', id: 'STATS' }],
    }),
    getSAStores: builder.query({
      query: (params = {}) => ({ url: '/super-admin/stores', params }),
      providesTags: [{ type: 'SuperAdmin', id: 'STORES' }],
    }),
    getOrganizations: builder.query({
      query: (params = {}) => ({ url: '/super-admin/organizations', params }),
      providesTags: [{ type: 'SuperAdmin', id: 'ORGANIZATIONS' }],
    }),
    getStoreRequests: builder.query({
      query: () => '/super-admin/store-requests',
      providesTags: [{ type: 'SuperAdmin', id: 'REQUESTS' }],
    }),
    getStoreRequestNotifications: builder.query({
      query: () => '/super-admin/store-request-notifications',
      providesTags: [{ type: 'SuperAdmin', id: 'REQUEST_NOTIFICATIONS' }],
    }),
    readStoreRequestNotification: builder.mutation({
      query: (id) => ({ url: `/super-admin/store-request-notifications/${id}/read`, method: 'PATCH' }),
      invalidatesTags: [{ type: 'SuperAdmin', id: 'REQUEST_NOTIFICATIONS' }],
    }),
    approveStoreRequest: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/super-admin/store-requests/${id}/approve`, method: 'POST', body }),
      invalidatesTags: [{ type: 'SuperAdmin', id: 'REQUESTS' }, { type: 'SuperAdmin', id: 'STORES' },
        { type: 'SuperAdmin', id: 'ORGANIZATIONS' }],
    }),
    rejectStoreRequest: builder.mutation({
      query: ({ id, reason }) => ({ url: `/super-admin/store-requests/${id}/reject`, method: 'POST', body: { reason } }),
      invalidatesTags: [{ type: 'SuperAdmin', id: 'REQUESTS' }],
    }),
    getOrganizationDetail: builder.query({
      query: ({ id, page = 1, limit = 20 }) => ({ url: `/super-admin/organizations/${id}`, params: { page, limit } }),
      providesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id: `ORG-${id}` }],
    }),
    updateOrganizationStatus: builder.mutation({
      query: ({ id, status }) => ({ url: `/super-admin/organizations/${id}/status`, method: 'PATCH', body: { status } }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id: `ORG-${id}` }, { type: 'SuperAdmin', id: 'ORGANIZATIONS' }],
    }),
    updateOrganizationQuota: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/super-admin/organizations/${id}/quota`, method: 'PATCH', body }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id: `ORG-${id}` }, { type: 'SuperAdmin', id: 'ORGANIZATIONS' }],
    }),
    updateStorePolicy: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/super-admin/stores/${id}/policy`, method: 'PATCH', body }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id }, { type: 'SuperAdmin', id: 'STORES' }],
    }),
    createSupportGrant: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/super-admin/stores/${id}/support-grants`, method: 'POST', body }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id: `SUPPORT-${id}` }],
    }),
    revokeSupportGrant: builder.mutation({
      query: ({ id, grantId }) => ({ url: `/super-admin/stores/${id}/support-grants/${grantId}`, method: 'DELETE' }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id: `SUPPORT-${id}` }],
    }),
    getStoreDetail: builder.query({
      query: (id) => `/super-admin/stores/${id}`,
      providesTags: (r, e, id) => [{ type: 'SuperAdmin', id }],
    }),
    getDeletionPreview: builder.query({
      query: (id) => `/super-admin/stores/${id}/deletion-preview`,
      providesTags: (r, e, id) => [{ type: 'SuperAdmin', id: `DELETE-${id}` }],
    }),
    deleteArchivedStore: builder.mutation({
      query: ({ id, confirmStoreId, password, retry = false }) => ({
        url: `/super-admin/stores/${id}/permanent-deletion${retry ? '/retry' : ''}`,
        method: 'POST', body: { confirmStoreId, password },
      }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id: `DELETE-${id}` },
        { type: 'SuperAdmin', id: 'STORES' }, { type: 'SuperAdmin', id: 'ORGANIZATIONS' }],
    }),
    createStore: builder.mutation({
      query: (body) => ({ url: '/super-admin/stores', method: 'POST', body }),
      invalidatesTags: [{ type: 'SuperAdmin', id: 'STORES' }, { type: 'SuperAdmin', id: 'STATS' }],
    }),
    updateSubscription: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/super-admin/stores/${id}/subscription`, method: 'PATCH', body }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id }, { type: 'SuperAdmin', id: 'STORES' }],
    }),
    toggleStoreStatus: builder.mutation({
      query: (id) => ({ url: `/super-admin/stores/${id}/toggle`, method: 'PATCH' }),
      invalidatesTags: (r, e, id) => [{ type: 'SuperAdmin', id }, { type: 'SuperAdmin', id: 'STORES' }],
    }),
    updateModules: builder.mutation({
      query: ({ id, enabledModules }) => ({ url: `/super-admin/stores/${id}/modules`, method: 'PATCH', body: { enabledModules } }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id }],
    }),
    updateLimits: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/super-admin/stores/${id}/limits`, method: 'PATCH', body }),
      invalidatesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id }],
    }),
    logSupportAccess: builder.mutation({
      query: ({ id, reason }) => ({ url: `/super-admin/stores/${id}/support-access`, method: 'POST', body: { reason } }),
    }),
    getSupportAccessLogs: builder.query({
      query: ({ id, page = 1 }) => ({ url: `/super-admin/stores/${id}/support-access`, params: { page } }),
      providesTags: (r, e, { id }) => [{ type: 'SuperAdmin', id: `SUPPORT-${id}` }],
    }),
    getSAAuditLogs: builder.query({
      query: (params = {}) => ({ url: '/super-admin/audit-logs', params }),
      providesTags: [{ type: 'AuditLog', id: 'SA_LIST' }],
    }),
  }),
});

export const {
  useGetSystemStatsQuery,
  useGetSAStoresQuery,
  useGetOrganizationsQuery,
  useGetStoreRequestsQuery,
  useGetStoreRequestNotificationsQuery,
  useReadStoreRequestNotificationMutation,
  useApproveStoreRequestMutation,
  useRejectStoreRequestMutation,
  useGetOrganizationDetailQuery,
  useUpdateOrganizationStatusMutation,
  useUpdateOrganizationQuotaMutation,
  useUpdateStorePolicyMutation,
  useCreateSupportGrantMutation,
  useRevokeSupportGrantMutation,
  useGetStoreDetailQuery,
  useGetDeletionPreviewQuery,
  useDeleteArchivedStoreMutation,
  useCreateStoreMutation,
  useUpdateSubscriptionMutation,
  useToggleStoreStatusMutation,
  useUpdateModulesMutation,
  useUpdateLimitsMutation,
  useLogSupportAccessMutation,
  useGetSupportAccessLogsQuery,
  useGetSAAuditLogsQuery,
} = superAdminApi;
