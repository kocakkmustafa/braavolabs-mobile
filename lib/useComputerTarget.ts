import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Pipeline } from "./api";
import { NO_CHOICE, settleChoice, type ComputerChoice } from "./codeTaskChoice";
import { planCodeTask, type CodeTaskPlan, type EnrolledComputer } from "./codeTaskDispatch";
import { computerName, isComputerTask, parseComputers } from "./computerTarget";
import type { LaunchScope } from "./templateLaunch";

type ReadOpts = { forceCloud?: boolean; canReplayAfterRefresh?: () => boolean };

/**
 * The computers of one workflow screen and the choice made there. The screen is keyed by session and workflow, so nothing
 * here outlives a sign-out. `computers`: undefined = being read, null = could not be read.
 */
export function useComputerTarget(pipeline: Pipeline | null, token: string | null) {
  const active = isComputerTask(pipeline);
  const [computers, setComputers] = useState<EnrolledComputer[] | null | undefined>(undefined);
  const [choice, setChoice] = useState<ComputerChoice>(NO_CHOICE);
  const reads = useRef(0);

  const read = useCallback(async (sendToken: string, opts?: ReadOpts) => {
    const ticket = ++reads.current;
    // Only the newest read may speak: an older answer could bring back a computer that was just removed.
    const show = (list: EnrolledComputer[] | null) => {
      if (ticket !== reads.current) return;
      setComputers(list);
      setChoice((c) => settleChoice(list, c));
    };
    try {
      const list = parseComputers(await api.listComputers(sendToken, opts));
      show(list);
      return list;
    } catch (e) {
      show(null);
      throw e;
    }
  }, []);

  const reload = useCallback(async () => {
    if (active && token) await read(token).catch(() => undefined);
  }, [active, token, read]);
  useEffect(() => { void reload(); }, [reload]);

  /** Reads the list again and checks the choice the person saw at the tap against it. `null` = the list could not be understood. */
  const plan = async (sendToken: string, fresh: Pipeline, scope: LaunchScope, opts?: ReadOpts): Promise<CodeTaskPlan | null> => {
    const list = await read(sendToken, opts);
    return list && planCodeTask({ fresh, scope, computers: list, ...choice });
  };

  /** Whether the server took the name. The list is read again either way. */
  const rename = async (computerId: string, text: string): Promise<boolean> => {
    const name = computerName(text);
    if (!token || name === null) return false;
    const done = await api.nameComputer(token, computerId, name).then(() => true, () => false);
    await reload();
    return done;
  };

  return { active, computers, choice, setChoice, reload, plan, rename };
}
export type ComputerTarget = ReturnType<typeof useComputerTarget>;
