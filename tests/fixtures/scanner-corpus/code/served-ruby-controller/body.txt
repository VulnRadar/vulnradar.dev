class CartsController < ApplicationController
  def restore
    @cart = Marshal.load(params[:cart])
    render json: @cart
  end
end
