import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rewriteFollowUpDeterministic } from '../graph.js';
import type { ConversationMessage } from '../prompt.js';

describe('rewriteFollowUpDeterministic - Multi-turn Context Understanding', () => {
  describe('Simple jenjang substitution', () => {
    it('should rewrite "Kalau S2?" after asking about S1', () => {
      const history: ConversationMessage[] = [
        { role: 'user', content: 'Berapa SKS minimal untuk S1?' },
        { role: 'assistant', content: 'SKS minimal untuk S1 adalah 144 SKS...' },
      ];
      const query = 'Kalau S2?';
      const result = rewriteFollowUpDeterministic(query, history);
      
      assert.strictEqual(result, 'Berapa SKS minimal untuk S2?');
    });

    it('should rewrite "Kalau untuk S2?" with extra words', () => {
      const history: ConversationMessage[] = [
        { role: 'user', content: 'Berapa SKS minimal untuk S1?' },
      ];
      const query = 'Kalau untuk S2?';
      const result = rewriteFollowUpDeterministic(query, history);
      
      assert.strictEqual(result, 'Berapa SKS minimal untuk S2?');
    });

    it('should rewrite "Untuk magister?" after asking about sarjana', () => {
      const history: ConversationMessage[] = [
        { role: 'user', content: 'Berapa lama studi program sarjana?' },
      ];
      const query = 'Untuk magister?';
      const result = rewriteFollowUpDeterministic(query, history);
      
      assert.strictEqual(result, 'Berapa lama studi program magister?');
    });
  });

  describe('Real-world conversation flows', () => {
    it('should handle typical SKS conversation flow', () => {
      let history: ConversationMessage[] = [];
      
      // Turn 1
      const q1 = 'Berapa SKS minimal untuk S1?';
      let result = rewriteFollowUpDeterministic(q1, history);
      assert.strictEqual(result, q1); // No rewrite needed
      
      history.push({ role: 'user', content: q1 });
      history.push({ role: 'assistant', content: 'SKS minimal S1 adalah 144 SKS...' });
      
      // Turn 2 - Follow-up
      const q2 = 'Kalau untuk S2?';
      result = rewriteFollowUpDeterministic(q2, history);
      assert.strictEqual(result, 'Berapa SKS minimal untuk S2?');
      
      history.push({ role: 'user', content: q2 });
      history.push({ role: 'assistant', content: 'SKS minimal S2 adalah 36 SKS...' });
      
      // Turn 3 - Another follow-up
      const q3 = 'Bagaimana dengan S3?';
      result = rewriteFollowUpDeterministic(q3, history);
      assert.strictEqual(result, 'Berapa SKS minimal untuk S3?');
    });
  });
});
