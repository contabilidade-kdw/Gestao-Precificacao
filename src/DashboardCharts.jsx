import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from 'recharts';

export default function DashboardCharts({ analytics, money }) {
  const totalComposition = analytics.composition.reduce((sum, item) => sum + item.value, 0);
  const compactMoney = new Intl.NumberFormat('pt-BR', {
    style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 0,
  });

  return <div className="dashboard-analytics-grid">
    <section className="panel dashboard-panel">
      <header className="dashboard-panel-heading"><div><h3>Evolução: faturamento vs. custos totais</h3><p className="muted">Últimos 6 meses · custos diretos e rateio de despesas indiretas.</p></div></header>
      <div className="dashboard-bar-chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={analytics.monthlyTrend} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barGap={5}>
            <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: '#64748B', fontSize: 11 }} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#94A3B8', fontSize: 10 }} tickFormatter={(value) => compactMoney.format(value)} width={72} />
            <Tooltip formatter={(value, key) => [money(value), key === 'revenue' ? 'Faturamento' : 'Custo total']} />
            <Legend formatter={(key) => key === 'revenue' ? 'Faturamento realizado' : 'Custo total'} />
            <Bar dataKey="revenue" name="revenue" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={38} />
            <Bar dataKey="cost" name="cost" fill="#94A3B8" radius={[4, 4, 0, 0]} maxBarSize={38} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>

    <section className="panel dashboard-panel">
      <header className="dashboard-panel-heading"><div><h3>Composição média do preço</h3><p className="muted">Distribuição financeira no período selecionado.</p></div></header>
      {totalComposition > 0
        ? <div className="dashboard-composition-layout">
          <div className="dashboard-donut-chart"><ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={analytics.composition.filter((item) => item.value > 0)} dataKey="value" nameKey="name" innerRadius={55} outerRadius={79} paddingAngle={3} stroke="none">
                {analytics.composition.filter((item) => item.value > 0).map((item) => <Cell key={item.key} fill={item.color} />)}
              </Pie>
              <Tooltip formatter={(value, name) => [money(value), name]} />
            </PieChart>
          </ResponsiveContainer><div className="dashboard-donut-center"><strong>{money(analytics.current.revenue)}</strong><span>vendas</span></div></div>
          <div className="dashboard-composition-legend">{analytics.composition.map((item) => <div key={item.key}><span className="dashboard-legend-name"><i style={{ backgroundColor: item.color }} />{item.name}</span><strong>{(item.value / totalComposition * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</strong></div>)}</div>
        </div>
        : <div className="dashboard-chart-empty">Sem vendas no período selecionado.</div>}
      <p className="dashboard-chart-note">Custos diretos usam o custo unitário registrado na venda; o rateio percentual usa os parâmetros atuais. Impostos sem valor registrado aparecem como zero.</p>
    </section>
  </div>;
}
