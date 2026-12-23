import { useEffect, useRef } from "react";
import * as ec from "echarts/core";
import { LineChart, PieChart, BarChart } from "echarts/charts";
import { TooltipComponent, GridComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
ec.use([
  LineChart,
  PieChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
]);
export default function Chart({
  options,
  label,
  click,
}: {
  options: ec.EChartsCoreOption;
  label: string;
  click?: (i: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const chart = ec.init(el);
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el);
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: "Inter Variable, sans-serif" },
      ...options,
    });
    if (click) chart.on("click", (p) => click(p.dataIndex));
    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [options, click]);
  return <div ref={ref} className="graph" role="img" aria-label={label} />;
}
