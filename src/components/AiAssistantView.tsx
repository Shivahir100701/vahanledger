import React, { useState } from 'react';
import { Send, Bot, User as UserIcon } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

const SUGGESTED_QUESTIONS = [
  'Which vehicle generated the highest profit so far?',
  'Where is my money being spent across expense categories?',
  'Which customers have the highest outstanding balance?',
  'Which vehicles are generating losses or high maintenance costs?',
  'List all pending unloading entries, unbilled LRs, and expiring vehicle documents.',
];

export function AiAssistantView() {
  const { erp } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const askQuestion = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || loading) return;

    setError(null);
    const now = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [...prev, { role: 'user', content: q, timestamp: now }]);
    setInput('');
    setLoading(true);

    try {
      const res = await apiRequest<{ answer: string; model: string }>('/api/ai/assistant', {
        method: 'POST',
        body: { question: q },
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.answer,
          timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch (err: any) {
      setError(err?.message || 'AI Business Analyst request failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    askQuestion(input);
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">AI Business Analyst</h1>
        <p className="text-xs text-slate-500 mt-1">
          Answers are strictly grounded in live, authorized PostgreSQL records for {erp?.activeCompany.name}. Financial figures are never fabricated.
        </p>
      </div>

      {/* Quick Owner Queries */}
      <div className="p-4 rounded-lg bg-white border border-slate-200">
        <div className="text-xs font-semibold text-slate-700 mb-3">Quick Management Questions</div>
        <div className="flex flex-wrap gap-2">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={loading}
              onClick={() => askQuestion(q)}
              className="text-left px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      {/* Conversation Thread */}
      <div className="rounded-lg bg-white border border-slate-200 flex flex-col min-h-[420px]">
        <div className="flex-1 p-5 space-y-5 overflow-y-auto max-h-[520px]">
          {messages.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center px-6">
              <Bot className="w-8 h-8 text-slate-400 mb-3" />
              <p className="text-sm font-semibold text-slate-800">
                Ask any operational or financial question about your fleet
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-md">
                The analyst inspects your company&apos;s live revenue, diesel expenditure, vehicle
                profitability, customer receivables, and document expiries before responding.
              </p>
            </div>
          ) : (
            messages.map((msg, i) => (
              <div
                key={i}
                className={`flex items-start gap-3 ${
                  msg.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                {msg.role === 'assistant' && (
                  <div className="w-7 h-7 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0 mt-0.5">
                    <Bot className="w-4 h-4" />
                  </div>
                )}
                <div
                  className={`max-w-2xl rounded-lg px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-blue-700 text-white'
                      : 'bg-slate-50 border border-slate-200 text-slate-800'
                  }`}
                >
                  <div>{msg.content}</div>
                  <div
                    className={`mt-1.5 text-[11px] font-mono ${
                      msg.role === 'user' ? 'text-blue-200' : 'text-slate-400'
                    }`}
                  >
                    {msg.timestamp}
                  </div>
                </div>
                {msg.role === 'user' && (
                  <div className="w-7 h-7 rounded-md bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                    <UserIcon className="w-4 h-4" />
                  </div>
                )}
              </div>
            ))
          )}
          {loading && (
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <div className="w-7 h-7 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <span>Analyzing live PostgreSQL ledger & fleet metrics...</span>
            </div>
          )}
        </div>

        {error && (
          <div className="mx-5 mb-3 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-4 border-t border-slate-200 flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about vehicle profit, diesel spend, customer outstanding, or compliance..."
            className="flex-1 px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Analyze</span>
          </button>
        </form>
      </div>
    </div>
  );
}
