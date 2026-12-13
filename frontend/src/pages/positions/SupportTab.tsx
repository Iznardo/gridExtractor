// Support: every time the support leaves base after a recall or a death, the
// first thing he does and where (the game start is on the Level 1 tab). The roams view is on hold until
// its redesign (see docs/BACKLOG.md); the API still serves the roams.
import { TabControls } from "./common";
import { useTabFilters } from "./format";
import { SupportOpenings } from "./SupportOpenings";

type Props = { teamId: number | null; dateFrom?: string; dateTo?: string };

export function SupportTab(props: Props) {
  const { state, setState, filters } = useTabFilters(props);
  return (
    <div className="pos-tab">
      <TabControls state={state} setState={setState} />
      {filters && <SupportOpenings filters={filters} />}
    </div>
  );
}
