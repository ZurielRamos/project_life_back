import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { Permissions } from '../auth/permissions.enum';
import { CurrentCustomer } from '../customers/decorators/current-customer.decorator';
import { CustomerJwtGuard } from '../customers/guards/customer-jwt.guard';
import type { AuthenticatedCustomer } from '../customers/interfaces/customer-jwt.interface';
import { FavoriteEventDto, MergeFavoritesDto } from './dto/favorites.dto';
import { FavoritesService, type FavoriteInsights } from './favorites.service';

/** Favoritos del cliente con sesión (por tienda: el cliente es de una tienda). */
@Public()
@UseGuards(CustomerJwtGuard)
@Controller('customers/me/favorites')
export class CustomerFavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  async list(@CurrentCustomer() c: AuthenticatedCustomer): Promise<{ designIds: string[] }> {
    return { designIds: await this.favorites.list(c.id) };
  }

  @Put(':designId')
  async add(
    @CurrentCustomer() c: AuthenticatedCustomer,
    @Param('designId', ParseUUIDPipe) designId: string,
  ): Promise<{ designIds: string[] }> {
    return { designIds: await this.favorites.add(c.id, designId) };
  }

  @Delete(':designId')
  async remove(
    @CurrentCustomer() c: AuthenticatedCustomer,
    @Param('designId', ParseUUIDPipe) designId: string,
  ): Promise<{ designIds: string[] }> {
    return { designIds: await this.favorites.remove(c.id, designId) };
  }

  /** Al iniciar sesión: suma los favoritos del dispositivo a la cuenta. */
  @Post('merge')
  @HttpCode(HttpStatus.OK)
  async merge(
    @CurrentCustomer() c: AuthenticatedCustomer,
    @Body() dto: MergeFavoritesDto,
  ): Promise<{ designIds: string[] }> {
    return { designIds: await this.favorites.merge(c.id, dto.designIds) };
  }
}

/** Visitante sin cuenta: solo cuenta para la métrica (sus favoritos son locales). */
@Public()
@Controller('storefront/favorites')
export class GuestFavoritesController {
  constructor(private readonly favorites: FavoritesService) {}

  @Post('event')
  @HttpCode(HttpStatus.NO_CONTENT)
  async event(@Body() dto: FavoriteEventDto): Promise<void> {
    await this.favorites.guestEvent(dto.store, dto.designId, dto.action);
  }
}

/** Métrica del admin: diseños más guardados en una tienda. */
@Controller('stores/:id/favorite-insights')
export class FavoriteInsightsController {
  constructor(private readonly favorites: FavoritesService) {}

  @Get()
  @RequirePermissions(Permissions.StoresRead)
  insights(@Param('id', ParseUUIDPipe) id: string): Promise<FavoriteInsights> {
    return this.favorites.insights(id);
  }
}
