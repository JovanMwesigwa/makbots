import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';

/**
 * PUT /integrations/:integration/grants/:agentId — what the agent may do
 * with your account, e.g. ["view", "create"]. None takes its access away.
 * The integration's own keys are checked by the service.
 */
export class SetGrantDto {
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  permissions!: string[];
}
