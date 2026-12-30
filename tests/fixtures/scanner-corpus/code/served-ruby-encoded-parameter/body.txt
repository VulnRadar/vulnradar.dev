class PrefsController < ApplicationController
  def restore
    @prefs = Marshal.load(Base64.decode64(params[:prefs]))
    render json: @prefs
  end
end
