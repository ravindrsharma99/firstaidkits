"""add corporate quote contact fields

Revision ID: b1a2c3d4e5f6
Revises: 7c4f607b44c6
Create Date: 2026-10-19 10:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


revision = 'b1a2c3d4e5f6'
down_revision = '7c4f607b44c6'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('bulk_quote_requests', sa.Column('user_id', sa.String(length=36), nullable=True))
    op.add_column('bulk_quote_requests', sa.Column('gstin', sa.String(length=15), nullable=True))
    op.add_column('bulk_quote_requests', sa.Column('estimated_budget', sa.Numeric(precision=12, scale=2), nullable=True))
    op.create_index(op.f('ix_bulk_quote_requests_user_id'), 'bulk_quote_requests', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index(op.f('ix_bulk_quote_requests_user_id'), table_name='bulk_quote_requests')
    op.drop_column('bulk_quote_requests', 'estimated_budget')
    op.drop_column('bulk_quote_requests', 'gstin')
    op.drop_column('bulk_quote_requests', 'user_id')
