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
  const instance = useRef<ec.ECharts | null>(null);
  useEffect(() => {
    const el = ref.current!;
    const chart = ec.init(el);
    instance.current = chart;
    // ResizeObserver also fires on mount. Avoid a second layout at the same size.
    const observer = new ResizeObserver(() => {
      if (
        chart.getWidth() !== el.clientWidth ||
        chart.getHeight() !== el.clientHeight
      )
        chart.resize();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.dispose();
      instance.current = null;
    };
  }, []);
  useEffect(() => {
    const chart = instance.current!;
    chart.setOption(
      {
        animation: false,
        textStyle: { fontFamily: "Inter Variable, sans-serif" },
        ...options,
      },
      { notMerge: true },
    );
    if (click) chart.on("click", (p) => click(p.dataIndex));
    return () => {
      if (!chart.isDisposed()) chart.off("click");
    };
  }, [options, click]);
  return <div ref={ref} className="graph" role="img" aria-label={label} />;
}
