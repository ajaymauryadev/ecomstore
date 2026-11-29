import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, Cell, PieChart, Pie,
} from 'recharts';

function fmt(n) {
  const abs = Math.abs(n ?? 0);
  if (abs >= 100000) return `₹${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `₹${(abs / 1000).toFixed(1)}K`;
  return `₹${abs.toLocaleString('en-IN')}`;
}
function fmtFull(n) {
  return n == null ? '—' : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const CHART_COLORS = ['#174cd0', '#3b82f6', '#10b981', '#8b5cf6', '#ef4444', '#06b6d4', '#f97316'];

const tooltipStyle = {
  contentStyle: { background: '#0f2740', border: '1px solid #1e3a5f', borderRadius: 8 },
  labelStyle: { color: '#94a3b8' },
  itemStyle: { color: '#f1f5f9' },
};


export default function ReportChart({ kind, data }) {
  if (kind === 'daily') {
    const hours = data;
    return (<ResponsiveContainer width="100%" height={280}>
              <BarChart data={hours} margin={{ top: 0, right: 0, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e3a5f" />
                <XAxis dataKey="label" tick={{ fill: '#64748b', fontSize: 10 }} />
                <YAxis tickFormatter={fmt} tick={{ fill: '#64748b', fontSize: 10 }} width={50} />
                <Tooltip {...tooltipStyle} formatter={(v) => fmtFull(v)} labelFormatter={(l) => `Hour: ${l}`} />
                <Bar isAnimationActive={false} dataKey="sales" fill="var(--brand-blue)" radius={[3, 3, 0, 0]} name="Sales" />
              </BarChart>
            </ResponsiveContainer>);
  }
  if (kind === 'monthly') {
    const days = data;
    return (<ResponsiveContainer width="100%" height={280}>
              <AreaChart data={days} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--brand-blue)" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="var(--brand-blue)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e3a5f" />
                <XAxis dataKey="day" tick={{ fill: '#64748b', fontSize: 11 }} />
                <YAxis tickFormatter={fmt} tick={{ fill: '#64748b', fontSize: 10 }} width={50} />
                <Tooltip {...tooltipStyle} formatter={(v) => fmtFull(v)} labelFormatter={(l) => `Day ${l}`} />
                <Area isAnimationActive={false} type="monotone" dataKey="sales" stroke="var(--brand-blue)" strokeWidth={2} fill="url(#salesGrad)" name="Sales" />
              </AreaChart>
            </ResponsiveContainer>);
  }
  if (kind === 'yearly') {
    const months = data;
    return (<ResponsiveContainer width="100%" height={280}>
              <BarChart data={months} margin={{ top: 0, right: 0, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e3a5f" />
                <XAxis dataKey="label" tick={{ fill: '#64748b', fontSize: 11 }} />
                <YAxis tickFormatter={fmt} tick={{ fill: '#64748b', fontSize: 10 }} width={55} />
                <Tooltip {...tooltipStyle} formatter={(v) => fmtFull(v)} />
                <Bar isAnimationActive={false} dataKey="sales" fill="var(--brand-blue)" radius={[4, 4, 0, 0]} name="Sales" />
              </BarChart>
            </ResponsiveContainer>);
  }
  if (kind === 'products') {
    const products = data;
    return (<ResponsiveContainer width="100%" height={220}>
                <BarChart data={products.slice(0, 10)} layout="vertical" margin={{ top: 0, right: 10, left: 80, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e3a5f" horizontal={false} />
                  <XAxis type="number" tickFormatter={fmt} tick={{ fill: '#64748b', fontSize: 10 }} />
                  <YAxis type="category" dataKey="productName" tick={{ fill: '#94a3b8', fontSize: 11 }} width={80} />
                  <Tooltip {...tooltipStyle} formatter={(v) => fmtFull(v)} />
                  <Bar isAnimationActive={false} dataKey="totalRevenue" fill="var(--brand-blue)" radius={[0, 4, 4, 0]} name="Revenue" />
                </BarChart>
              </ResponsiveContainer>);
  }
  if (kind === 'categories') {
    const categories = data;
    return (<ResponsiveContainer width="100%" height={250}>
                <PieChart>
                  <Pie isAnimationActive={false} data={categories} cx="50%" cy="50%" innerRadius={65} outerRadius={100} paddingAngle={3} dataKey="totalRevenue" nameKey="categoryName">
                    {categories.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                  </Pie>
                  <Tooltip {...tooltipStyle} formatter={(v) => fmtFull(v)} />
                </PieChart>
              </ResponsiveContainer>);
  }
  return null;
}
