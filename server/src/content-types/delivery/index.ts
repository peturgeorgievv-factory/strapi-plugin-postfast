import schema from './schema.json';

export default {
  schema: {
    ...schema,
    // One row per claim, so the same publish can never be sent twice, even across servers.
    indexes: [
      { name: 'postfast_deliveries_claim_key_unique', columns: ['claim_key'], type: 'unique' },
      {
        name: 'postfast_deliveries_target_index',
        columns: ['target_uid', 'target_document_id', 'target_locale'],
      },
    ],
  },
};
