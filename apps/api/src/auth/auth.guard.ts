import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IAuthProvider } from '../ports/auth';
import { AUTH_PROVIDER } from '../ports/tokens';
import { bearerToken } from './bearer-token';
import { IS_PUBLIC_KEY } from './public.decorator';
import { tagRequestUser, userTagKeyFromEnv } from './user-tag';

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly userTagKey = userTagKeyFromEnv();

  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH_PROVIDER) private readonly authProvider: IAuthProvider,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const token = bearerToken(request.headers);

    if (!token) throw new UnauthorizedException();

    request.user = await this.authProvider.verifyToken(token);
    tagRequestUser(request, request.user.id, this.userTagKey);
    return true;
  }
}
