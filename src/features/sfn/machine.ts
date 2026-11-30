import { useQuery } from "@tanstack/react-query";

import { useTarget } from "@/components/target-context";
import { callOp } from "@/lib/aws-client";

export type Described = {
  stateMachineArn: string;
  name: string;
  status?: string;
  type?: string;
  definition: string;
  roleArn?: string;
  creationDate?: string;
  loggingConfiguration?: {
    level?: string;
    includeExecutionData?: boolean;
    destinations?: { cloudWatchLogsLogGroup?: { logGroupArn?: string } }[];
  };
  tracingConfiguration?: { enabled?: boolean };
};

// A state machine by its name (the ARN is found in the list), or null when there is none of that name.
export function useMachine(machine: string, enabled = true) {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "sfn", "machine", machine, region],
    enabled,
    queryFn: async (): Promise<Described | null> => {
      let token: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await callOp<{ stateMachines?: { name: string; stateMachineArn: string }[]; nextToken?: string }>(
          tid,
          "sfn",
          "ListStateMachines",
          token ? { nextToken: token } : {},
          region,
        );
        const hit = r.stateMachines?.find((m) => m.name === machine);
        if (hit)
          return callOp<Described>(
            tid,
            "sfn",
            "DescribeStateMachine",
            { stateMachineArn: hit.stateMachineArn },
            region,
          );
        token = r.nextToken;
        if (!token) break;
      }
      return null;
    },
  });
}
