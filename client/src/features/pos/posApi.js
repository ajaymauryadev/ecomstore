import { baseApi } from '../../api/baseApi';
import { orderViewTags, soldProductIds, stockViewTags } from '../../api/workspaceTags';

export const posApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    resolveShopCommand: builder.mutation({ query: (body) => ({ url: '/pos/shop-assistant/resolve', method: 'POST', body }) }),
    getPOSVoiceStatus: builder.query({ query: () => '/pos/voice/status' }),
    getAssistantStatus: builder.query({ query: () => '/pos/assistant/status', providesTags: [{ type: 'POS', id: 'ASSISTANT' }] }),
    updateAssistantSettings: builder.mutation({
      query: (body) => ({ url: '/pos/assistant/settings', method: 'PATCH', body }),
      invalidatesTags: [{ type: 'POS', id: 'ASSISTANT' }],
    }),
    planPOSCommand: builder.mutation({ query: (body) => ({ url: '/pos/assistant/plan', method: 'POST', body }),
      invalidatesTags: [{ type: 'POS', id: 'ASSISTANT' }] }),
    runPOSTextCommand: builder.mutation({
      query: (body) => ({ url: '/pos/commands/text', method: 'POST', body }),
      invalidatesTags: [{ type: 'POS', id: 'BILLS' }, ...stockViewTags()],
    }),
    getCounterBills: builder.query({ query: () => '/pos/bills', providesTags: [{ type: 'POS', id: 'BILLS' }] }),
    getCounterBill: builder.query({ query: (id) => `/pos/bills/${id}`, providesTags: [{ type: 'POS', id: 'BILLS' }] }),
    createCounterBill: builder.mutation({
      query: (body) => ({ url: '/pos/bills', method: 'POST', body }),
      invalidatesTags: [{ type: 'POS', id: 'BILLS' }],
    }),
    changeCounterBill: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/pos/bills/${id}`, method: 'PATCH', body }),
      invalidatesTags: [{ type: 'POS', id: 'BILLS' }, ...stockViewTags()],
    }),
    commandCounterBill: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/pos/bills/${id}/commands`, method: 'POST', body }),
      invalidatesTags: [{ type: 'POS', id: 'BILLS' }, ...stockViewTags()],
    }),
    settleCounterBill: builder.mutation({
      query: ({ id, ...body }) => ({ url: `/pos/bills/${id}/settlements`, method: 'POST', body }),
      invalidatesTags: [{ type: 'POS', id: 'ORDERS' }, { type: 'POS', id: 'BILLS' }],
    }),
    transcribePOSVoice: builder.mutation({
      query: ({ audio, durationSeconds, requestId }) => {
        const body = new FormData();
        const extension = { 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/wav': 'wav' }[audio.type] || 'webm';
        body.append('audio', audio, `speech.${extension}`);
        body.append('durationSeconds', String(durationSeconds));
        body.append('requestId', requestId);
        return { url: '/pos/voice/transcribe', method: 'POST', body, timeout: 20000 };
      },
    }),
    createPOSOrder: builder.mutation({
      query: ({ idempotencyKey, ...body }) => ({
        url: '/pos/order',
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body,
        timeout: 30000,
      }),
      invalidatesTags: (result, error, { items }) => error ? [] : [
        { type: 'POS', id: 'BILLS' },
        ...orderViewTags(result?.data?.order?._id),
        ...stockViewTags(soldProductIds(items)),
        { type: 'POS', id: 'ORDERS' },
        ...(result?.data?.order?.udharCustomerId ? [{ type: 'Udhar' }] : []),
      ],
    }),

    getPOSUdharCustomer: builder.query({
      query: (phone) => ({ url: '/pos/udhar-customer', params: { phone } }),
      providesTags: (result) => [{ type: 'Udhar', id: result?.data?.customer?._id ?? 'LIST' }],
    }),
    getPOSUdharCustomers: builder.query({
      query: (params) => ({ url: '/pos/udhar-customers', params }),
      providesTags: [{ type: 'Udhar', id: 'LIST' }],
    }),

    getPOSOrders: builder.query({
      query: (params) => ({ url: '/pos/orders', params }),
      providesTags: [{ type: 'POS', id: 'ORDERS' }],
    }),
  }),
});

export const { useCreatePOSOrderMutation, useGetPOSUdharCustomerQuery, useGetPOSUdharCustomersQuery, useGetPOSOrdersQuery, useTranscribePOSVoiceMutation,
  useResolveShopCommandMutation,
  useGetPOSVoiceStatusQuery,
  useGetCounterBillsQuery, useLazyGetCounterBillQuery, useCreateCounterBillMutation, useChangeCounterBillMutation, useCommandCounterBillMutation, useSettleCounterBillMutation,
  useRunPOSTextCommandMutation, useGetAssistantStatusQuery, useUpdateAssistantSettingsMutation, usePlanPOSCommandMutation } = posApi;
