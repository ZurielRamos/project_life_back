import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from '../customers/entities/customer.entity';
import { StoresModule } from '../stores/stores.module';
import { CustomerFavorite } from './entities/customer-favorite.entity';
import { StoreDesignFavorite } from './entities/store-design-favorite.entity';
import {
  CustomerFavoritesController,
  FavoriteInsightsController,
  GuestFavoritesController,
} from './favorites.controller';
import { FavoritesService } from './favorites.service';

/** Favoritos de las tiendas (cuenta del cliente + métrica de guardados). */
@Module({
  imports: [
    TypeOrmModule.forFeature([CustomerFavorite, StoreDesignFavorite, Customer]),
    StoresModule,
  ],
  controllers: [
    CustomerFavoritesController,
    GuestFavoritesController,
    FavoriteInsightsController,
  ],
  providers: [FavoritesService],
})
export class FavoritesModule {}
